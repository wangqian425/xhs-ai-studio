import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { composeNote } from '@/lib/noteGen';
import { requireUser } from '@/lib/auth';

/**
 * 给同一条记录「换一版文案」。
 *
 * 重新随机一组写作角度与开头风格，重新看一遍成片（如果配了视觉模型），
 * 然后覆盖标题/正文/标签，并记录修订历史。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  await req.json().catch(() => ({}));
  const note = await prisma.note.findUnique({ where: { id }, include: { job: true } });
  if (!note) return fail('笔记不存在或已被删除', 404);

  const job = note.job;
  if (!job) return fail('这条笔记没有关联生成任务，无法重新生成', 400);

  const productAssets = await prisma.asset.findMany({
    where: { jobId: job.id, role: 'product' },
    select: { sourceName: true },
  });
  const outputAssets = await prisma.asset.findMany({
    where: { jobId: job.id, role: 'output' },
    select: { url: true },
  });

  // 换一版时也要避开上一版自己的标题
  const avoidTitles = note.title?.trim() ? [note.title] : [];

  const next = await composeNote(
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
    { avoidTitles },
  );

  const revisions = [...((note.revisions as unknown[]) ?? [])];
  revisions.push({
    at: new Date().toISOString(),
    action: 'ai-regenerate',
    before: note.body,
    after: next.body,
  });

  const updated = await prisma.note.update({
    where: { id },
    data: {
      title: next.title,
      body: next.body,
      tags: next.tags,
      revisions: revisions as never,
    },
  });

  return ok({ note: updated, title: next.title, body: next.body, tags: next.tags }, '已换一版文案');
}
