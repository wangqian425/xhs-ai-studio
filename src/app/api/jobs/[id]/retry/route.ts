import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { enqueueJob } from '@/lib/queue';
import { requireUser } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

/** 用同样的提示词与参考图再生成一次 */
export async function POST(_req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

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
      poseMode: source.poseMode,
      aspectRatio: source.aspectRatio,
      // 重试沿用原来的种子：这样姿势分配与 seed 序列完全一致，
      // 才能真正复现上次的出图结果来定位问题。
      seedBase: source.seedBase,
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

  await enqueueJob(job.id);
  return ok({ id: job.id }, '已重新排队，生成完成后会自动刷新');
}
