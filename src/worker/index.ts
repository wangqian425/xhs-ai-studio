import { Worker } from "bullmq";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";
import { redisConnection } from "../lib/queue";
import { buildProvider, type ProviderRow } from "../lib/providers/registry";
import { loadRef } from "../lib/refs";
import { buildErrorText } from "../lib/http";
import { saveImage } from "../lib/storage";
import { composeNote } from "../lib/noteGen";
import type { RefInput } from "../lib/providers/types";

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

    // 生图输入 = 模板自带的参考图 + 本次上传的产品图
    const templateRefs = job.template?.refAssets ?? [];
    const productAssets = job.assets.filter((a) => a.role === "product");

    const refInputs: RefInput[] = [];
    const pushRef = async (
      asset: { url: string },
      role: string,
    ): Promise<void> => {
      try {
        const { buf, mime } = await loadRef(asset.url);
        refInputs.push({ role, url: asset.url, buf, mime });
      } catch {
        /* 单张参考图缺失不阻断 */
      }
    };

    for (const ref of templateRefs) await pushRef(ref, "ref");
    for (const asset of productAssets) await pushRef(asset, "product");

    const provider = buildProvider(providerRow);
    const outputAssetIds: string[] = [];

    for (let i = 0; i < Math.max(1, job.count); i++) {
      const result = await provider.generate({
        prompt: job.prompt,
        negativePrompt: job.negative,
        refs: refInputs,
        aspectRatio: "3:4",
        count: 1,
      });
      if (result.images.length === 0) throw new Error("模型没有返回图片");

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
      }

      await prisma.generation.create({
        data: {
          jobId: job.id,
          providerId: providerRow.id,
          model: providerRow.model,
          requestJson: {
            prompt: job.prompt,
            negative: job.negative,
            refs: refInputs.map((r) => r.url),
          },
          responseJson: { images: outputAssetIds },
          cost: result.cost,
          durationMs: Date.now() - started,
        },
      });
    }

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
