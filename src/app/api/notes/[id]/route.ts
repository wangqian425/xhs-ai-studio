import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { requireUser } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const note = await prisma.note.findUnique({ where: { id } });
  if (!note) return fail('笔记不存在或已被删除', 404);
  return ok(note, '笔记已加载');
}

export async function PATCH(req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const current = await prisma.note.findUnique({ where: { id } });
  if (!current) return fail('笔记不存在或已被删除', 404);

  const data: Record<string, unknown> = {};
  const revisions = [...((current.revisions as unknown[]) ?? [])];
  for (const key of ['title', 'body', 'tags', 'status', 'images']) {
    if (body[key] === undefined) continue;
    // 内容没变的字段不记修订记录，避免把「保存」变成一堆噪音
    if (key === 'title' || key === 'body') {
      if (String(body[key]) === String(current[key] ?? '')) continue;
    }
    data[key] = body[key];
    if (key === 'title' || key === 'body') {
      revisions.push({ at: new Date().toISOString(), action: 'manual-edit', field: key, before: current[key], after: body[key] });
    }
  }
  if (!Object.keys(data).length) return fail('没有需要保存的内容', 400);
  data.revisions = revisions;

  const updated = await prisma.note.update({ where: { id }, data: data as never });
  return ok(updated, '笔记已保存');
}
