import { Worker } from "bullmq";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";
import { redisConnection } from "../lib/queue";
import { buildProvider, type ProviderRow } from "../lib/providers/registry";
import { loadRef } from "../lib/refs";
import { buildErrorText } from "../lib/http";
import { saveImage } from "../lib/storage";
import { composeNote } from "../lib/noteGen";
import { buildImagePrompt, FIXED_NEGATIVE } from "../lib/imagePrompt";
import { mergeNegative } from "../lib/template";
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
    // 模板参考图分成「背景图（最多 1 张）」与「姿势参考图（多张）」
    const templateRefs = (job.template?.refAssets ?? []) as unknown as RefAssetRow[];
    const bgAssets = templateRefs.filter((r) => (r.refRole ?? "bg") === "bg");
    const allPoseAssets = templateRefs.filter((r) => r.refRole === "pose");

    // 用户勾选的姿势图（是模板姿势图的子集）；没勾 = 全部姿势里随机分配
    const selectedIds = new Set(job.poseAssetIds ?? []);
    const selectedPoseAssets =
      selectedIds.size > 0
        ? allPoseAssets.filter((r) => selectedIds.has(r.id))
        : [];
    // 用户勾选的姿势图可能被模板改过导致失效，兜底退回全部姿势
    const poseAssets = selectedPoseAssets.length > 0 ? selectedPoseAssets : allPoseAssets;

    // 产品图快照按上传顺序（seq）排好，逐张轮换套用
    const productAssets = job.assets
      .filter((a) => a.role === "product")
      .sort((a, b) => a.seq - b.seq || a.createdAt.getTime() - b.createdAt.getTime());

    // 用户勾选了姿势 → 严格按勾选顺序轮换；
    // 用户没勾选 → 在全部姿势里随机洗牌，让相邻成片的姿势不重复。
    const poseOrder = selectedPoseAssets.length > 0 ? poseAssets : shuffle(poseAssets);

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
    const poseRefs = await Promise.all(
      poseOrder.map(async (p) => ({ asset: p, ref: await loadOne(p, "pose") })),
    );
    const productRefs = await Promise.all(
      productAssets.map(async (p) => ({ asset: p, ref: await loadOne(p, "product") })),
    );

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
    for (let i = 0; i < total; i++) {
      // 本张成片用哪张姿势图、哪张产品图：
      // 用户勾选 → 按勾选顺序轮换；没勾 → 在随机洗牌的姿势里轮换
      const poseSlot = poseRefs.length ? poseRefs[i % poseRefs.length] : null;
      const productSlot = productRefs.length ? productRefs[i % productRefs.length] : null;

      // 顺序固定为 姿势 → 背景 → 产品。
      //
      // 关键：Seedream 这类模型会把数组第 1 张当作「画面主体」来锚定，
      // 所以姿势参考图必须占 image[0]。如果背景图排在第一位，
      // 而背景图里正好有一个人（对镜自拍人像），模型会把那个人连同姿势
      // 整张搬过来 —— 姿势参考图就完全失效了。
      //
      // 注意：数组顺序 ≠ 裁剪优先级。裁剪优先级在 providers/types.ts 的
      // REF_PRIORITY（产品 > 姿势 > 背景），那是「超限时丢哪张」用的。
      const rawRefs: RefInput[] = [];
      if (poseSlot?.ref) rawRefs.push(poseSlot.ref);
      if (bgRef) rawRefs.push(bgRef);
      if (productSlot?.ref) rawRefs.push(productSlot.ref);

      // 先按供应商能力裁剪，再据此生成清单 —— 顺序反了编号就会错位
      const refs = limitRefs(rawRefs, provider.capabilities);

      const variantNote = buildVariantNote({
        refs,
        poseSlot: poseSlot?.asset ?? null,
        poseTotal: poseRefs.length,
        posePoolTotal: allPoseAssets.length,
        productSlot: productSlot?.asset ?? null,
        productTotal: productRefs.length,
        index: i,
        total,
      });

      const prompt = buildImagePrompt({
        refs,
        // job.prompt 已经是「模板提示词 + 本次补充提示词」合并后的结果，
        // 这里不要再单独传 extraPrompt，否则补充内容会重复出现两遍
        templatePrompt: job.prompt,
        variantNote,
      });

      const result = await provider.generate({
        prompt,
        negativePrompt: mergeNegative(job.negative, FIXED_NEGATIVE),
        refs,
        aspectRatio: "3:4",
        count: 1,
      });
      if (result.images.length === 0) throw new Error("模型没有返回图片");

      const idsForThis: string[] = [];
      for (const img of result.images) {
        const saved = await saveImage(img.buf, {
          prefix: "out",
          aspect: "3:4",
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
 */
function buildVariantNote(opts: {
  refs: RefInput[];
  poseSlot: { sourceName?: string } | null;
  poseTotal: number;
  posePoolTotal: number;
  productSlot: { sourceName?: string } | null;
  productTotal: number;
  index: number;
  total: number;
}): string {
  const parts: string[] = [`本张为第 ${opts.index + 1}/${opts.total} 张。`];

  // 找到各类参考图在模型实际收到的数组里的序号（从 1 开始）
  const numOf = (role: string): number =>
    opts.refs.findIndex((r) => r.role === role) + 1;
  const poseNum = numOf("pose");
  const bgNum = numOf("bg");
  const productNum = numOf("product");

  if (opts.poseSlot && poseNum > 0) {
    const name = opts.poseSlot.sourceName?.trim();
    parts.push(
      `第 ${poseNum} 张（姿势参考图${name ? ` ${name}` : ""}）是画面主体，` +
        `人物的动作、身体朝向、手持物、镜头高度与取景视角必须与第 ${poseNum} 张完全一致。`,
    );
  } else {
    parts.push("本张没有姿势参考图，姿态自然放松即可。");
  }

  if (bgNum > 0) {
    parts.push(
      `第 ${bgNum} 张（背景参考图）只提供场景与光线，其中的人物、手部与动作不得出现在成片中。`,
    );
  }

  if (opts.productSlot && productNum > 0) {
    const name = opts.productSlot.sourceName?.trim();
    parts.push(
      `本张只使用第 ${productNum} 张（产品参考图${name ? ` ${name}` : ""}）里的那件产品，不得出现其它款式。`,
    );
  }

  if (opts.posePoolTotal > opts.poseTotal && opts.poseTotal > 0) {
    parts.push(
      `模板共 ${opts.posePoolTotal} 张姿势参考图，本次分配到其中的 ${opts.poseTotal} 张。`,
    );
  }

  return parts.join("");
}

/** 洗牌（Fisher-Yates），返回新数组 */
function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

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
