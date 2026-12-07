'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Button, Layout, Menu, Tag, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { LogoutOutlined } from '@ant-design/icons';
import { apiPost } from '@/lib/client';

export type NavUser = {
  username: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
};

const MENU = [
  { key: '/', label: '工作台', href: '/', adminOnly: false },
  { key: '/records', label: '生成记录', href: '/records', adminOnly: false },
  { key: '/templates', label: '模板', href: '/templates', adminOnly: false },
  { key: '/providers', label: '生图供应商', href: '/providers', adminOnly: true },
  { key: '/users', label: '用户管理', href: '/users', adminOnly: true },
];

/** 找出当前路径该高亮的菜单项 */
function activeKey(pathname: string): string {
  // "/" 不能用 startsWith 判断——任何路径都以 "/" 开头，会永远命中「工作台」
  if (pathname === '/') return '/';
  const hit = MENU.filter((m) => m.key !== '/' && pathname.startsWith(m.key)).sort(
    (a, b) => b.key.length - a.key.length,
  )[0];
  return hit?.key ?? '/';
}

export default function AppNav({
  user,
  children,
}: {
  user: NavUser;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const selected = activeKey(pathname);
  const [busy, setBusy] = useState(false);

  // 普通账号看不到「生图供应商」「用户管理」
  const menu = MENU.filter((m) => !m.adminOnly || user.isAdmin);

  async function logout() {
    setBusy(true);
    try {
      await apiPost('/api/auth/logout');
      router.replace('/login');
      router.refresh();
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusy(false);
    }
  }

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider width={208} theme="light" style={{ borderRight: '1px solid #eee' }}>
        <div style={{ padding: '18px 20px 12px' }}>
          <Link href="/">
            <Typography.Text strong style={{ fontSize: 15 }}>
              小红书 AI 图文台
            </Typography.Text>
          </Link>
          <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>
            选模板 → 传产品图 → 一键生成
          </div>
        </div>
        <Menu
          mode="inline"
          // 用 pathname 驱动高亮，菜单自身不维护选中态，避免点击后激活项不跟随
          selectedKeys={[selected]}
          items={menu.map((m) => ({
            key: m.key,
            label: <Link href={m.href}>{m.label}</Link>,
          }))}
        />

        {/* 底部：当前账号 + 退出登录 */}
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            width: 208,
            padding: '12px 16px 16px',
            borderTop: '1px solid #eee',
            background: '#fff',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <Typography.Text strong style={{ fontSize: 13 }}>
              {user.displayName || user.username}
            </Typography.Text>
            {user.isAdmin ? <Tag color="gold">管理员</Tag> : <Tag>普通账号</Tag>}
          </div>
          <div className="muted" style={{ marginBottom: 8 }}>
            {user.username}
          </div>
          <Button
            size="small"
            icon={<LogoutOutlined />}
            loading={busy}
            onClick={logout}
            block
          >
            退出登录
          </Button>
        </div>
      </Layout.Sider>
      <Layout>
        <Layout.Content style={{ padding: 24 }}>{children}</Layout.Content>
      </Layout>
    </Layout>
  );
}
