import { cookies } from 'next/headers';
import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { verifyPassword } from '@/lib/password';
import { SESSION_COOKIE, signSessionToken } from '@/lib/session';
import { isRequestHttps, sessionCookieOptions } from '@/lib/auth';

export const runtime = 'nodejs';

/**
 * 登录失败限流。
 *
 * 内存计数（进程内），够挡住「脚本暴力试密码」这种场景。
 * 多实例部署下每个实例各算各的，但这是内部工具，可接受。
 *
 * 计数只记「密码错」这一种情况：
 * 参数缺失（400）不是攻击，账号停用（403）也不是，都不计。
 * 锁定期内如果密码是对的，照样放行 —— 免得管理员正在用却被自己锁在外面。
 */
const MAX_FAILS = 10;
const LOCK_MS = 10 * 60 * 1000;
const fails = new Map<string, { count: number; until: number }>();

function keyOf(ip: string, username: string) {
  return `${ip}|${username.toLowerCase()}`;
}

function lockedUntil(key: string): number {
  const rec = fails.get(key);
  if (!rec) return 0;
  if (rec.until <= Date.now()) {
    fails.delete(key);
    return 0;
  }
  return rec.until;
}

function recordFail(key: string) {
  const rec = fails.get(key);
  if (!rec || rec.until <= Date.now()) {
    fails.set(key, { count: 1, until: Date.now() + LOCK_MS });
    return;
  }
  rec.count += 1;
  if (rec.count >= MAX_FAILS) rec.until = Date.now() + LOCK_MS;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const username = String(body?.username ?? '').trim();
  const password = String(body?.password ?? '');

  // 参数缺失不是攻击，不计入失败次数
  if (!username || !password) {
    return fail('请输入用户名和密码', 400);
  }

  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown';
  const key = keyOf(ip, username);

  const user = await prisma.user.findUnique({ where: { username } });
  // 用户不存在时也走一次哈希校验，避免通过响应耗时猜出用户名是否存在
  const stored = user?.passwordHash ?? 'scrypt$00$00';
  const matched = verifyPassword(password, stored);

  // 密码是对的就不管锁 —— 免得密码刚输对却被限流挡在门外
  if (user && matched && user.enabled) {
    fails.delete(key);

    const token = await signSessionToken({ uid: user.id, role: user.role });
    const store = await cookies();
    // secure 标志按实际协议定：线上是 http，标了 secure 浏览器就不会存
    store.set(SESSION_COOKIE, token, sessionCookieOptions(await isRequestHttps(req)));

    return ok(
      {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        isAdmin: user.role === 'admin',
      },
      `欢迎回来，${user.displayName || user.username}`,
    );
  }

  // 到这里说明密码错了（或账号不存在/停用），开始限流判定
  const until = lockedUntil(key);
  if (until) {
    const mins = Math.ceil((until - Date.now()) / 60000);
    return fail(`密码错误次数过多，请 ${mins} 分钟后再试`, 429);
  }

  if (!user || !matched) {
    recordFail(key);
    return fail('用户名或密码不正确', 401);
  }

  // 账号存在且密码正确，但被停用了
  return fail('该账号已被停用，请联系管理员', 403);
}
