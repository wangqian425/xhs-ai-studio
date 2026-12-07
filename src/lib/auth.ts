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
 * production 下加 secure，走 nginx/https 时 Cookie 不会被明文带出去。
 */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_TTL_SEC,
    secure: process.env.NODE_ENV === 'production',
  };
}

/** 清 Cookie 用的选项（maxAge=0 即可让浏览器立刻丢弃） */
export function clearCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
    secure: process.env.NODE_ENV === 'production',
  };
}
