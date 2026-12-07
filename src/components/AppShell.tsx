import type { ReactNode } from 'react';
import { currentUser } from '@/lib/auth';
import AppNav from '@/components/AppNav';

/**
 * 应用外壳（服务端组件）。
 *
 * 在这里读一次登录态，把用户信息传给客户端的 AppNav，
 * 由它按角色决定显示哪些菜单。
 *
 * 未登录时 middleware 会把请求重定向到 /login，
 * 所以这里拿不到用户就渲染一个空壳（登录页用不到侧边栏）。
 */
export default async function AppShell({ children }: { children: ReactNode }) {
  const user = await currentUser();

  if (!user) {
    return <>{children}</>;
  }

  return (
    <AppNav
      user={{
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        isAdmin: user.isAdmin,
      }}
    >
      {children}
    </AppNav>
  );
}
