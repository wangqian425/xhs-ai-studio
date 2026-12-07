import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import { checkPasswordStrength, hashPassword } from '@/lib/password';

export const runtime = 'nodejs';

/** 账号列表（仅管理员） */
export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const rows = await prisma.user.findMany({
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      username: true,
      displayName: true,
      role: true,
      enabled: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  return ok(rows, `已加载 ${rows.length} 个账号`);
}

/** 新建账号（仅管理员） */
export async function POST(req: Request) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const body = await req.json().catch(() => ({}));
  const username = String(body?.username ?? '').trim();
  const password = String(body?.password ?? '');
  const displayName = String(body?.displayName ?? '').trim();
  const role = body?.role === 'admin' ? 'admin' : 'user';

  if (!username) return fail('请填写用户名', 400);
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    return fail('用户名只能是 3-32 位的字母、数字、下划线、点或短横线', 400);
  }
  const weak = checkPasswordStrength(password);
  if (weak) return fail(weak, 400);

  const exists = await prisma.user.findUnique({ where: { username } });
  if (exists) return fail(`用户名「${username}」已存在`, 409);

  const created = await prisma.user.create({
    data: {
      username,
      passwordHash: hashPassword(password),
      displayName,
      role,
      enabled: true,
    },
    select: { id: true, username: true, displayName: true, role: true, enabled: true },
  });

  return ok(created, `账号「${created.username}」已创建`);
}
