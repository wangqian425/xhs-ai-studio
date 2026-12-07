import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { bindTemplateRefs, parseRefBinding } from '@/lib/templateRefs';
import { requireUser } from '@/lib/auth';

export async function GET() {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const rows = await prisma.template.findMany({
    orderBy: [{ isDefault: 'desc' }, { isSystem: 'desc' }, { createdAt: 'asc' }],
    include: { refAssets: { orderBy: { createdAt: 'asc' } } },
  });
  return ok(rows, `已加载 ${rows.length} 个模板`);
}

export async function POST(req: Request) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const body = await req.json().catch(() => ({}));
  if (!body?.name || !String(body.name).trim()) {
    return fail('请填写模板名称', 400);
  }
  const created = await prisma.template.create({
    data: {
      name: String(body.name).trim(),
      prompt: String(body.prompt ?? ''),
      negativePrompt: String(body.negativePrompt ?? ''),
    },
  });
  // 可选：创建时直接带上已上传的背景图
  const binding = parseRefBinding(body as Record<string, unknown>);
  if (binding) {
    await bindTemplateRefs(created.id, binding);
  }
  const full = await prisma.template.findUniqueOrThrow({
    where: { id: created.id },
    include: { refAssets: true },
  });
  return ok(full, `模板「${full.name}」已创建`);
}
