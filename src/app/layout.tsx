import type { Metadata } from 'next';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import AppShell from '@/components/AppShell';
import FeedbackProvider from '@/components/FeedbackProvider';
import './globals.css';

export const metadata: Metadata = {
  title: '小红书 AI 图文工作台',
  description: '品牌预设模板 + 款图 → 对镜自拍成片 + 小红书笔记文案',
};

// 根布局里读了 cookies()（AppShell 取登录态），
// 必须动态渲染，否则构建期静态预渲染会因拿不到请求上下文而报错。
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <AntdRegistry>
          <ConfigProvider locale={zhCN} theme={{ token: { colorPrimary: '#ff2e4d', borderRadius: 8 } }}>
            <FeedbackProvider>
              <AppShell>{children}</AppShell>
            </FeedbackProvider>
          </ConfigProvider>
        </AntdRegistry>
      </body>
    </html>
  );
}
