import 'server-only';

import { cookies } from 'next/headers';
import { prisma } from '@/lib/db';
import { SESSION_COOKIE, SESSION_TTL_SEC, verifySessionToken } from '@/lib/session';

/**
 * 登录态与权限判断。
 *
 * 只跑在 Node runtime（路由、Server Component），middleware 走 session.ts。
 */

export type CurrentUser = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
};

export function isAdminRole(role: string): boolean {
  return role === 'admin';
}

/**
 * 读取当前登录用户。
 *
 * 除了验签，还回查数据库 —— 账号被删除或停用后，
 * 手里那张旧 Cookie 立刻失效，不用等它自然过期。
 */
export async function currentUser(): Promise<CurrentUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const payload = await verifySessionToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({ where: { id: payload.uid } });
  if (!user || !user.enabled) return null;

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    isAdmin: isAdminRole(user.role),
  };
}

/** 路由守卫：必须是登录用户 */
export async function requireUser(): Promise<CurrentUser | null> {
  return currentUser();
}

/** 路由守卫：必须是管理员 */
export async function requireAdmin(): Promise<CurrentUser | null> {
  const user = await currentUser();
  if (!user || !user.isAdmin) return null;
  return user;
}

/**
 * Cookie 选项。
 *
 * secure 标志要按「当前请求实际是不是 HTTPS」来定，不能只看 NODE_ENV：
 * secure 的 Cookie 在 http:// 页面下浏览器会直接拒绝存储
 * （Chrome 只对 localhost 豁免），表现就是「登录接口返回 200，
 * 但页面永远停在登录页」。
 *
 * 线上是 nginx 反代到 3000，浏览器到 nginx 可能走 HTTP，
 * nginx 通过 X-Forwarded-Proto 告诉后端原始协议，所以读这个头。
 */
export function sessionCookieOptions(isHttps?: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_TTL_SEC,
    secure: isHttps === true,
  };
}

/** 清 Cookie 用的选项（maxAge=0 即可让浏览器立刻丢弃） */
export function clearCookieOptions(isHttps?: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
    secure: isHttps === true,
  };
}

/**
 * 判断当前请求是否走 HTTPS。
 *
 * 优先看 nginx 传来的 X-Forwarded-Proto；
 * 没有这个头（本地直连 3000）就看请求自身的 URL。
 */
export async function isRequestHttps(req?: Request): Promise<boolean> {
  const forwarded = req?.headers.get('x-forwarded-proto');
  if (forwarded) return forwarded.split(',')[0].trim() === 'https';

  const url = req?.url;
  if (url) {
    try {
      return new URL(url).protocol === 'https:';
    } catch {
      /* 忽略非法 URL */
    }
  }
  return false;
}
