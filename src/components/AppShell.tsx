'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Layout, Menu, Typography } from 'antd';
import type { ReactNode } from 'react';

const MENU = [
  { key: "/", label: "工作台", href: "/" },
  { key: "/records", label: "生成记录", href: "/records" },
  { key: "/templates", label: "模板", href: "/templates" },
  { key: "/providers", label: "生图供应商", href: "/providers" },
];

/** 找出当前路径该高亮的菜单项 */
function activeKey(pathname: string): string {
  // "/" 不能用 startsWith 判断——任何路径都以 "/" 开头，会永远命中「工作台」
  if (pathname === "/") return "/";
  const hit = MENU.filter((m) => m.key !== "/" && pathname.startsWith(m.key)).sort(
    (a, b) => b.key.length - a.key.length,
  )[0];
  return hit?.key ?? "/";
}

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const selected = activeKey(pathname);

  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Layout.Sider
        width={208}
        theme="light"
        style={{ borderRight: "1px solid #eee" }}
      >
        <div style={{ padding: "18px 20px 12px" }}>
          <Link href="/">
            <Typography.Text strong style={{ fontSize: 15 }}>
              小红书 AI 图文台
            </Typography.Text>
          </Link>
          <div style={{ fontSize: 12, color: "#999", marginTop: 4 }}>
            选模板 → 传产品图 → 一键生成
          </div>
        </div>
        <Menu
          mode="inline"
          // 用 pathname 驱动高亮，菜单自身不维护选中态，避免点击后激活项不跟随
          selectedKeys={[selected]}
          items={MENU.map((m) => ({
            key: m.key,
            label: <Link href={m.href}>{m.label}</Link>,
          }))}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Content style={{ padding: 24 }}>{children}</Layout.Content>
      </Layout>
    </Layout>
  );
}
