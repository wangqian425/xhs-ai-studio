import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { rewriteCopy } from '@/lib/text';
import { requireUser } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

const ACTIONS: Record<string, string> = {
  tone: '换一种语气重写（例如更口语/更冷静/更种草）',
  hook: '重写开头钩子，前两句更有吸引力',
  selling: '强化卖点，把穿搭细节写得更具体',
  shorter: '压缩篇幅，去掉冗余表达',
  longer: '补充细节与使用场景',
  title: '只重写标题',
  body: '只重写正文',
};

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? 'body');
  const note = await prisma.note.findUnique({ where: { id } });
  if (!note) return fail('笔记不存在或已被删除', 404);

  const field = action === 'title' ? 'title' : action === 'body' ? 'body' : String(body.field ?? 'body');
  const source = field === 'title' ? note.title : note.body;
  const instruction = ACTIONS[action] ?? ACTIONS.body;

  try {
    const rewritten = await rewriteCopy({ text: source, action: instruction, extra: body.extra ? String(body.extra) : undefined });
    const revisions = [...((note.revisions as unknown[]) ?? [])];
    revisions.push({ at: new Date().toISOString(), action: `ai-${action}`, field, before: source, after: rewritten });
    const updated = await prisma.note.update({ where: { id }, data: { [field]: rewritten, revisions } as never });
    return ok({ field, before: source, after: rewritten, note: updated }, '已改写，可直接保存');
  } catch (err) {
    return fail(err instanceof Error ? err.message : '改写失败，请稍后再试', 500);
  }
}
