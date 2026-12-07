import { Worker } from "bullmq";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";
import { redisConnection } from "../lib/queue";
import { buildProvider, type ProviderRow } from "../lib/providers/registry";
import { loadRef } from "../lib/refs";
import { buildErrorText } from "../lib/http";
import { saveImage } from "../lib/storage";
import { composeNote } from "../lib/noteGen";
import { buildImagePrompt, buildVariantNote, FIXED_NEGATIVE } from "../lib/imagePrompt";
import { pickPoses } from "../lib/posePool";
import { normalizeAspect } from "../lib/aspectRatio";
import { mergeNegative } from "../lib/template";
import { generateGhostProduct } from "../lib/productGhost";
import { limitRefs, type RefInput } from "../lib/providers/types";

/** 参考图（含它在本次生成中的职责） */
type RefAssetRow = {
  id: string;
  url: string;
  role: string;
  refRole?: string | null;
  sourceName?: string;
};

async function runJob(jobId: string) {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: {
      provider: true,
      assets: true,
      template: { include: { refAssets: true } },
    },
  });
  if (!job || job.status === "succeeded") return;

  const started = Date.now();
  try {
    const providerRow = job.provider as unknown as ProviderRow | null;
    if (!providerRow) throw new Error("未选择生图供应商");

    const provider = buildProvider(providerRow);

    // ---- 参考图分类 ----
    // 只剩「背景图（最多 1 张）」；人物、姿态、场景、光线都来自它。
    const templateRefs = (job.template?.refAssets ?? []) as unknown as RefAssetRow[];
    const bgAssets = templateRefs.filter((r) => (r.refRole ?? "bg") === "bg");

    // 产品图快照按上传顺序（seq）排好，逐张轮换套用
    const productAssets = job.assets
      .filter((a) => a.role === "product")
      .sort((a, b) => a.seq - b.seq || a.createdAt.getTime() - b.createdAt.getTime());

    // 把图片读成 buffer；单张缺失不阻断整批
    const loadOne = async (
      asset: { id: string; url: string },
      role: string,
    ): Promise<RefInput | null> => {
      try {
        const { buf, mime } = await loadRef(asset.url);
        return { role, url: asset.url, buf, mime };
      } catch {
        console.warn(`[job] 参考图读取失败，跳过：${asset.url}`);
        return null;
      }
    };

    const bgRef = bgAssets[0] ? await loadOne(bgAssets[0], "bg") : null;
    const productRefs = await Promise.all(
      productAssets.map(async (p) => ({ asset: p, ref: await loadOne(p, "product") })),
    );

    // ---- 白底产品图 ----
    //
    // 用户上传的产品图通常带模特和手，和背景图里的人一起喂给模型时，
    // 两个来源对「手怎么摆」的要求互相冲突，模型会拼出第三只手。
    // 先把产品图重绘成一张干净的白底商品图，模型就只需把它穿到背景图的人身上。
    //
    // 每张产品图只转一次（多张成片复用同一张产品图时复用缓存），
    // 失败则回退用原产品图 —— 一张图转换失败不该拖垮整批生成。
    const ghostRefs = new Map<string, RefInput>();
    for (const { asset, ref } of productRefs) {
      if (!ref) continue;
      try {
        const ghost = await generateGhostProduct(provider, ref);
        ghostRefs.set(asset.id, ghost);
        // 落库并保存到磁盘，记录详情页可以回看本次用的白底产品图
        const saved = await saveImage(ghost.buf, { prefix: "ghost", aspect: "3:4" });
        const ghostAsset = await prisma.asset.create({
          data: {
            url: saved.url,
            thumbUrl: saved.thumbUrl,
            width: saved.width,
            height: saved.height,
            hash: saved.hash,
            role: "ghost",
            seq: asset.seq,
            jobId: job.id,
            sourceName: asset.sourceName,
          },
        });
        // 让后续引用拿到真实可访问的 url，而不是模型返回的临时地址
        ghostRefs.set(asset.id, { ...ghost, url: saved.url });
        console.log(`[job] 白底产品图已生成：${asset.sourceName ?? asset.id} (${ghostAsset.id})`);
      } catch (err) {
        console.warn(
          `[job] 白底产品图生成失败，回退用原产品图：${asset.sourceName ?? asset.id}`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    const outputAssetIds: string[] = [];
    const generationRows: {
      prompt: string;
      negative: string;
      refs: string[];
      outputIds: string[];
      cost: number;
      durationMs: number;
    }[] = [];

    const total = Math.max(1, job.count);

    // ---- 画幅 ----
    // 成片按用户选择的画幅输出（默认 3:4）。
    // 上传的参考图 / 产品图保留原图比例，只有成片按画幅走。
    const aspect = normalizeAspect(job.aspectRatio);

    // ---- 姿势分配 ----
    //
    // 固定姿态（默认）：所有成片都用同一套「照原样」文案，提示词与改造前完全一致。
    // 姿势池轮换：按 seed 洗牌后轮换，保证前 N 张姿势互不重复；
    // 同一个 seed 重试时分配结果不变，出问题能复现。
    const poseMode = job.poseMode === "pose" ? "pose" : "fixed";
    const poses =
      poseMode === "pose"
        ? pickPoses({ total, seed: job.seedBase })
        : [];
    const poseFlexible = poseMode === "pose";

    for (let i = 0; i < total; i++) {
      // 本张成片用哪张产品图：按上传顺序逐张轮换
      const productSlot = productRefs.length ? productRefs[i % productRefs.length] : null;
      // 优先用白底产品图；转换失败时回退原产品图
      const productRef =
        (productSlot ? ghostRefs.get(productSlot.asset.id) : null) ?? productSlot?.ref ?? null;

      // 顺序固定为 背景 → 白底产品图。
      //
      // 关键：Seedream 这类模型会把数组第 1 张当作「画面主体」来锚定，
      // 背景图里的人就是画面主体（姿态、场景、光线全保留），
      // 白底产品图排在后面只贡献「穿什么」，
      // 不会和背景图争夺身体 —— 这是消除「第三只手」的关键。
      //
      // 注意：数组顺序 ≠ 裁剪优先级。裁剪优先级在 providers/types.ts 的
      // REF_PRIORITY（产品 > 背景），那是「超限时丢谁」用的。
      const rawRefs: RefInput[] = [];
      if (bgRef) rawRefs.push(bgRef);
      if (productRef) rawRefs.push(productRef);

      // 先按供应商能力裁剪，再据此生成清单 —— 顺序反了编号就会错位
      const refs = limitRefs(rawRefs, provider.capabilities);

      const variantNote = buildVariantNote({
        refs,
        productSlot: productSlot?.asset ?? null,
        productTotal: productRefs.length,
        index: i,
        total,
        poseFlexible,
      });

      const pose = poseFlexible ? poses[i % poses.length] : null;

      const prompt = buildImagePrompt({
        refs,
        // job.prompt 已经是「模板提示词 + 本次补充提示词」合并后的结果，
        // 这里不要再单独传 extraPrompt，否则补充内容会重复出现两遍
        templatePrompt: job.prompt,
        variantNote,
        poseInstruction: pose ? pose.instruction : undefined,
        poseFidelity: pose ? pose.fidelityNote : undefined,
      });

      const result = await provider.generate({
        prompt,
        negativePrompt: mergeNegative(job.negative, FIXED_NEGATIVE),
        refs,
        aspectRatio: aspect,
        count: 1,
        // seed 只有部分供应商支持（目前是 Seedream）。
        // 不支持的供应商传了也是白传，所以按能力声明决定给不给。
        seed: provider.capabilities.supportsSeed
          ? String(job.seedBase + i * 7919)
          : undefined,
      });
      if (result.images.length === 0) throw new Error("模型没有返回图片");

      const idsForThis: string[] = [];
      for (const img of result.images) {
        const saved = await saveImage(img.buf, {
          prefix: "out",
          aspect,
        });
        const asset = await prisma.asset.create({
          data: {
            url: saved.url,
            thumbUrl: saved.thumbUrl,
            width: saved.width,
            height: saved.height,
            hash: saved.hash,
            role: "output",
            jobId: job.id,
            sourceName: `图${i + 1}`,
          },
        });
        outputAssetIds.push(asset.id);
        idsForThis.push(asset.id);
      }

      generationRows.push({
        prompt,
        // 记的是真正发出去的那份（含固定负面词），便于事后审计
        negative: mergeNegative(job.negative, FIXED_NEGATIVE),
        refs: refs.map((r) => r.url),
        outputIds: idsForThis,
        cost: result.cost,
        durationMs: Date.now() - started,
      });
    }

    // 每次模型调用单独记一条 Generation，便于逐张溯源
    for (const row of generationRows) {
      await prisma.generation.create({
        data: {
          jobId: job.id,
          providerId: providerRow.id,
          model: providerRow.model,
          requestJson: {
            prompt: row.prompt,
            negative: row.negative,
            refs: row.refs,
          },
          responseJson: { images: row.outputIds },
          cost: row.cost,
          durationMs: row.durationMs,
        },
      });
    }

    // 存一份组装后的完整提示词，方便在记录详情页审计「产品必须来自上传图」这条约束
    const firstPrompt = generationRows[0]?.prompt ?? "";
    await prisma.job.update({
      where: { id: job.id },
      data: { imagePrompt: firstPrompt },
    });

    let note: { title: string; body: string; tags: string[] };
    // 文案上下文：随机角度 + 同模板历史标题 + 款号，
    // 保证同一个模板每次生成的文案都不一样。
    const outputAssets = await prisma.asset.findMany({
      where: { jobId: job.id, role: "output" },
      select: { url: true },
    });
    note = await composeNote(
      {
        id: job.id,
        prompt: job.prompt,
        negative: job.negative,
        extraPrompt: job.extraPrompt,
        templateName: job.templateName,
        templateId: job.templateId,
      },
      {
        productNames: productAssets.map((a) => a.sourceName).filter(Boolean),
        outputUrls: outputAssets.map((a) => a.url),
      },
    );

    await prisma.note.upsert({
      where: { jobId: job.id },
      update: {
        title: note.title,
        body: note.body,
        tags: note.tags,
        images: outputAssetIds,
        revisions: [
          {
            at: new Date().toISOString(),
            action: "ai-generate",
            before: "",
            after: note.body,
          },
        ],
      },
      create: {
        jobId: job.id,
        title: note.title,
        body: note.body,
        tags: note.tags,
        images: outputAssetIds,
        status: "draft",
      },
    });

    await prisma.job.update({
      where: { id: jobId },
      data: { status: "succeeded", error: Prisma.JsonNull },
    });
  } catch (err) {
    // 供应商的完整报错（状态码 + 原始原因 + 排查建议）全部落库，页面不再只显示一个错误码
    const { message, fix, status, detail } = buildErrorText(err);
    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: "failed",
        error: {
          message,
          ...(fix ? { fix } : {}),
          ...(status ? { status } : {}),
          ...(detail && detail !== message ? { detail } : {}),
        },
      },
    });
    console.error(`[job] failed ${jobId} (${status ?? "-"}): ${message}`);
  }
}

/**
 * 本张成片的变体说明。
 *
 * 告诉模型「这张用的是第几张参考图」，让同一批多张图之间有明确的区分，
 * 避免模型把上一张的残留带进来。
 *
 * 编号必须来自「裁剪之后」的 refs —— 供应商不支持那么多图时，
 * 实际收到的数组顺序和编号都会变，照着原始顺序写就会指错图。
 *
 * 实现已迁到 src/lib/imagePrompt.ts（与提示词组装放在一起，
 * 固定姿态 / 姿势池两套文案才能共用同一份职责清单）。
 */
const concurrency = Number(process.env.MAX_CONCURRENCY ?? 3);

const worker = new Worker("xhs-jobs", async (job) => runJob(job.data.jobId), {
  connection: redisConnection,
  concurrency,
});

worker.on("completed", (job) => console.log("[job] done", job.data.jobId));
worker.on("failed", (job, err) =>
  console.error("[job] failed", job?.data?.jobId, err.message),
);

console.log(`worker started (concurrency=${concurrency})`);
