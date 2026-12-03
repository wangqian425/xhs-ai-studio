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
      count: source.count,
      status: 'running',
    },
  });

  if (refIds.length) {
    await prisma.asset.updateMany({
      where: { id: { in: refIds } },
      data: { jobId: job.id, role: 'product', templateId: null },
    });
  }

  await enqueueJob(job.id);
  return ok({ id: job.id }, '已重新排队，生成完成后会自动刷新');
}
