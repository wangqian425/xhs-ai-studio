import { cookies } from 'next/headers';
import { ok } from '@/lib/api';
import { SESSION_COOKIE } from '@/lib/session';
import { clearCookieOptions, isRequestHttps } from '@/lib/auth';

export const runtime = 'nodejs';

/** 退出登录：清掉会话 Cookie */
export async function POST(req: Request) {
  const store = await cookies();
  // 清 Cookie 的 secure 标志必须和当初下发时一致，否则浏览器清不掉
  store.set(SESSION_COOKIE, '', clearCookieOptions(await isRequestHttps(req)));
  return ok(null, '已退出登录');
}
