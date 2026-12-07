import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { currentUser } from '@/lib/auth';
import { checkPasswordStrength, hashPassword, verifyPassword } from '@/lib/password';

export const runtime = 'nodejs';

/** 修改自己的密码 */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return fail('请先登录', 401);

  const body = await req.json().catch(() => ({}));
  const oldPassword = String(body?.oldPassword ?? '');
  const newPassword = String(body?.newPassword ?? '');

  if (!oldPassword || !newPassword) {
    return fail('请填写原密码和新密码', 400);
  }

  const row = await prisma.user.findUnique({ where: { id: user.id } });
  if (!row) return fail('账号不存在', 404);
  if (!verifyPassword(oldPassword, row.passwordHash)) {
    return fail('原密码不正确', 400);
  }

  const weak = checkPasswordStrength(newPassword);
  if (weak) return fail(weak, 400);

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: hashPassword(newPassword) },
  });

  return ok(null, '密码已修改');
}
