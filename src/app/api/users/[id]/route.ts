import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import { checkPasswordStrength, hashPassword } from '@/lib/password';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/** 最后一个管理员不能被降级/停用/删除，否则没人能管账号了 */
async function assertNotLastAdmin(userId: string, action: string): Promise<string | null> {
  const adminCount = await prisma.user.count({ where: { role: 'admin', enabled: true } });
  if (adminCount > 1) return null;
  return `系统只剩一个管理员账号，不能${action}`;
}

/** 修改账号（仅管理员）：重置密码 / 改角色 / 启停用 / 改昵称 */
export async function PATCH(req: Request, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) return fail('账号不存在或已被删除', 404);

  const data: Record<string, unknown> = {};

  if (body?.password !== undefined) {
    const password = String(body.password);
    const weak = checkPasswordStrength(password);
    if (weak) return fail(weak, 400);
    data.passwordHash = hashPassword(password);
  }

  if (body?.displayName !== undefined) {
    data.displayName = String(body.displayName).trim();
  }

  if (body?.role !== undefined) {
    const role = body.role === 'admin' ? 'admin' : 'user';
    if (role !== target.role && target.role === 'admin') {
      const guard = await assertNotLastAdmin(id, '降级');
      if (guard) return fail(guard, 400);
    }
    data.role = role;
  }

  if (body?.enabled !== undefined) {
    const enabled = Boolean(body.enabled);
    if (!enabled && target.role === 'admin') {
      const guard = await assertNotLastAdmin(id, '停用');
      if (guard) return fail(guard, 400);
    }
    // 停用自己就别把自己踢下线了
    if (!enabled && target.id === admin.id) {
      return fail('不能停用当前登录的账号', 400);
    }
    data.enabled = enabled;
  }

  if (!Object.keys(data).length) return fail('没有需要修改的内容', 400);

  const updated = await prisma.user.update({
    where: { id },
    data: data as never,
    select: { id: true, username: true, displayName: true, role: true, enabled: true },
  });

  const msgs: string[] = [];
  if (data.passwordHash) msgs.push('密码已重置');
  if (data.role) msgs.push(`角色已改为${updated.role === 'admin' ? '管理员' : '普通账号'}`);
  if (data.enabled !== undefined) msgs.push(updated.enabled ? '已启用' : '已停用');
  if (data.displayName !== undefined) msgs.push('昵称已更新');

  return ok(updated, `账号「${updated.username}」${msgs.join('，') || '已保存'}`);
}

/** 删除账号（仅管理员） */
export async function DELETE(_req: Request, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const { id } = await ctx.params;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) return fail('账号不存在或已被删除', 404);

  if (target.id === admin.id) {
    return fail('不能删除当前登录的账号', 400);
  }
  if (target.role === 'admin') {
    const guard = await assertNotLastAdmin(id, '删除');
    if (guard) return fail(guard, 400);
  }

  await prisma.user.delete({ where: { id } });
  return ok({ id }, `账号「${target.username}」已删除`);
}
