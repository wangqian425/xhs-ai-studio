import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { setDefaultTemplate } from '@/lib/defaults';
import { collectAssetFiles, removeUnreferencedFiles } from '@/lib/assetFiles';
import { bindTemplateRefs, parseRefBinding } from '@/lib/templateRefs';
import { requireUser } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const tpl = await prisma.template.findUnique({
    where: { id },
    include: { refAssets: { orderBy: { createdAt: 'asc' } } },
  });
  if (!tpl) return fail('模板不存在或已被删除', 404);
  return ok(tpl, '模板已加载');
}

export async function PATCH(req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const current = await prisma.template.findUnique({ where: { id } });
  if (!current) return fail('模板不存在或已被删除', 404);

  // 「设为默认」是独立动作，不走普通字段更新
  if (body.isDefault !== undefined) {
    try {
      await setDefaultTemplate(body.isDefault ? id : null);
    } catch (err) {
      return fail(err instanceof Error ? err.message : '设置默认模板失败', 400);
    }
  }

  const data: Record<string, unknown> = {};
  if (body.name !== undefined) data.name = String(body.name).trim();
  if (body.prompt !== undefined) data.prompt = String(body.prompt);
  if (body.negativePrompt !== undefined) data.negativePrompt = String(body.negativePrompt);
  const hasFieldUpdate = Object.keys(data).length > 0;
  // 参考图整体替换（背景图）
  const binding = parseRefBinding(body as Record<string, unknown>);
  if (!hasFieldUpdate && !binding && body.isDefault === undefined) {
    return fail('没有需要保存的内容', 400);
  }
  if (hasFieldUpdate) {
    await prisma.template.update({ where: { id }, data: data as never });
  }

  // 替换参考图集合：先解绑旧图，再按 refRole 绑定新图
  if (binding) {
    await bindTemplateRefs(id, binding);
  }

  const updated = await prisma.template.findUniqueOrThrow({
    where: { id },
    include: { refAssets: { orderBy: { createdAt: 'asc' } } },
  });
  const msg =
    body.isDefault === true
      ? `已把「${updated.name}」设为默认模板`
      : body.isDefault === false
        ? `已取消「${updated.name}」的默认模板标记`
        : '模板已保存';
  return ok(updated, msg);
}

/**
 * 删除模板。
 * 会连带清理该模板绑定的参考图（数据库记录 + 本地文件）。
 * 历史生成记录会保留，模板名以快照形式留在记录里。
 */
export async function DELETE(_req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const tpl = await prisma.template.findUnique({
    where: { id },
    include: { refAssets: true },
  });
  if (!tpl) return fail('模板不存在或已被删除', 404);
  if (tpl.isSystem) return fail('系统模板不能删除，可以另存为新模板后再删除', 400);

  const refCount = tpl.refAssets.length;
  // 先删数据库记录（DB 里的 Asset 会随模板级联删除），再按引用计数清理文件：
  // 同一张图可能也存在于别的素材记录里，不能直接删磁盘文件。
  const files = collectAssetFiles(tpl.refAssets);
  await prisma.template.delete({ where: { id } });
  await removeUnreferencedFiles(files);

  const suffix = refCount ? `，同时清理了 ${refCount} 张参考图` : '';
  return ok({ id }, `模板「${tpl.name}」已删除${suffix}`);
}
