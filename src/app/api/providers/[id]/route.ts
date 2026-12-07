import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { encryptSecret } from '@/lib/crypto';
import { setDefaultProvider, ensureUsableDefaultProvider } from '@/lib/defaults';
import { requireAdmin } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const current = await prisma.provider.findUnique({ where: { id } });
  if (!current) return fail('供应商不存在或已被删除', 404);

  // 「设为默认」是独立动作
  if (body.isDefault !== undefined) {
    try {
      await setDefaultProvider(body.isDefault ? id : null);
    } catch (err) {
      return fail(err instanceof Error ? err.message : '设置默认供应商失败', 400);
    }
  }

  const data: Record<string, unknown> = {};
  for (const key of ['name', 'baseUrl', 'model', 'textModel', 'protocol', 'enabled', 'capabilities', 'requestTemplate', 'responseJsonPath']) {
    if (body[key] !== undefined) data[key] = body[key];
  }
  if (body.apiKey) data.apiKeyEnc = encryptSecret(String(body.apiKey));
  if (Object.keys(data).length) {
    await prisma.provider.update({ where: { id }, data: data as never });
  }

  // 停用或改了 Key 之后，默认项可能不再可用，这里做一次兜底
  await ensureUsableDefaultProvider();

  const updated = await prisma.provider.findUniqueOrThrow({ where: { id } });
  const msg =
    body.isDefault === true
      ? `已把「${updated.name}」设为默认供应商`
      : body.isDefault === false
        ? `已取消「${updated.name}」的默认供应商标记`
        : `供应商「${updated.name}」已保存`;
  return ok({ id: updated.id, isDefault: updated.isDefault }, msg);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const { id } = await ctx.params;
  const current = await prisma.provider.findUnique({ where: { id } });
  if (!current) return fail('供应商不存在或已被删除', 404);

  // 有历史任务引用的供应商不删，避免历史记录失去来源
  const jobCount = await prisma.job.count({ where: { providerId: id } });
  if (jobCount > 0) {
    return fail(`该供应商还有 ${jobCount} 条生成记录，请先停用而不是删除`, 400);
  }
  await prisma.provider.delete({ where: { id } });
  return ok({ id }, `供应商「${current.name}」已删除`);
}
