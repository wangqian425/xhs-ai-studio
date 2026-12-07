import { cookies } from 'next/headers';
import { ok } from '@/lib/api';
import { SESSION_COOKIE } from '@/lib/session';
import { clearCookieOptions } from '@/lib/auth';

export const runtime = 'nodejs';

/** 退出登录：清掉会话 Cookie */
export async function POST() {
  const store = await cookies();
  store.set(SESSION_COOKIE, '', clearCookieOptions());
  return ok(null, '已退出登录');
}
