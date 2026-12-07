import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { suggestTitles } from '@/lib/text';
import { requireUser } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const note = await prisma.note.findUnique({ where: { id } });
  if (!note) return fail('笔记不存在或已被删除', 404);
  try {
    const titles = await suggestTitles({ body: note.body, limit: 20 });
    return ok({ titles }, `已生成 ${titles.length} 个标题候选`);
  } catch (err) {
    return fail(err instanceof Error ? err.message : '生成标题失败，请稍后再试', 500);
  }
}
