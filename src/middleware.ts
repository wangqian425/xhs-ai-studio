import { NextResponse, type NextRequest } from 'next/server';
import { isAdminOnlyPath, isApiPath, isPublicPath } from '@/lib/access';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/session';

/**
 * 全局登录守卫。
 *
 * 三件事：
 *   1. 没登录 → API 返回 401，页面重定向到 /login
 *   2. 管理员专属路径 + 普通账号 → API 返回 403，页面重定向到 /
 *   3. 已登录访问 /login → 直接回首页（不让人卡在登录页）
 *
 * 只做「令牌有效 + 角色」这一层校验。
 * 账号是否被删除/停用由 src/lib/auth.ts 回查数据库判断 ——
 * 这样删号后旧 Cookie 立刻失效。
 */

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method.toUpperCase();

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = await verifySessionToken(token);
  const loggedIn = Boolean(session);
  const isAdmin = session?.role === 'admin';

  // 已登录的人不该再看到登录页
  if (pathname === '/login' && loggedIn) {
    return NextResponse.redirect(new URL('/', req.url));
  }

  // 公开路径放行
  if (isPublicPath(pathname)) return NextResponse.next();

  if (!loggedIn) {
    if (isApiPath(pathname)) {
      return NextResponse.json(
        { code: 401, msg: '请先登录', data: null },
        { status: 401 },
      );
    }
    const url = new URL('/login', req.url);
    // 记下原地址，登录后跳回去
    if (pathname !== '/') url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }

  // 管理员专属路径
  if (!isAdmin && isAdminOnlyPath(pathname, method)) {
    if (isApiPath(pathname)) {
      return NextResponse.json(
        { code: 403, msg: '没有权限访问该资源', data: null },
        { status: 403 },
      );
    }
    return NextResponse.redirect(new URL('/', req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * 排除静态资源与内部路径，减少无谓的 cookie 解析。
     * 注意：/api/files 是图片服务，登录后才能访问，所以不能排除。
     */
    '/((?!_next/static|_next/image|favicon.ico|robots.txt).*)',
  ],
};
