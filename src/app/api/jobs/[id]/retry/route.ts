import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { enqueueJob } from '@/lib/queue';

type Ctx = { params: Promise<{ id: string }> };

/** 用同样的提示词与参考图再生成一次 */
export async function POST(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const source = await prisma.job.findUnique({ where: { id }, include: { assets: true } });
  if (!source) return fail('记录不存在或已被删除', 404);
  if (!source.providerId) return fail('这条记录没有关联供应商，请重新创建任务', 400);

  const refIds = source.assets.filter((a) => a.role === 'product').map((a) => a.id);
  const job = await prisma.job.create({
    data: {
      name: source.name,
      templateId: source.templateId ?? undefined,
      templateName: source.templateName,
      providerId: source.providerId,
      prompt: source.prompt,
      negative: source.negative,
      extraPrompt: source.extraPrompt,
      // 沿用上次的姿势选择；上次是「随机分配」的话这里同样是空的
      poseAssetIds: source.poseAssetIds,
      count: source.count,
      status: 'running',
    },
  });

  if (refIds.length) {
    // 复制快照而不是改绑原行，避免把上一个任务的产品图抢走
    // seq 一并复制，保持产品图与成片的对应关系
    const assets = await prisma.asset.findMany({ where: { id: { in: refIds } } });
    for (const a of assets) {
      await prisma.asset.create({
        data: {
          url: a.url,
          thumbUrl: a.thumbUrl,
          width: a.width,
          height: a.height,
          hash: a.hash,
          role: 'product',
          seq: a.seq,
          jobId: job.id,
          sourceName: a.sourceName,
        },
      });
    }
  }

  if (source.poseAssetIds.length) {
    // 姿势图也留一份快照，记录详情页可以回看这次用的是哪几张
    const poses = await prisma.asset.findMany({
      where: { id: { in: source.poseAssetIds }, role: 'ref' },
    });
    for (const a of poses) {
      await prisma.asset.create({
        data: {
          url: a.url,
          thumbUrl: a.thumbUrl,
          width: a.width,
          height: a.height,
          hash: a.hash,
          role: 'pose',
          refRole: 'pose',
          jobId: job.id,
          sourceName: a.sourceName,
        },
      });
    }
  }

  await enqueueJob(job.id);
  return ok({ id: job.id }, '已重新排队，生成完成后会自动刷新');
}
