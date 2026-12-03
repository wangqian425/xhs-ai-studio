'use client';

import { App } from 'antd';
import { useEffect } from 'react';
import { registerApis } from '@/lib/feedback';

/**
 * 内层组件：放在 <App> 内部才能拿到带主题上下文的 message / modal 实例。
 */
function Registrar({ children }: { children: React.ReactNode }) {
  const { message, modal } = App.useApp();

  useEffect(() => {
    registerApis(message, modal);
  }, [message, modal]);

  return <>{children}</>;
}

/**
 * 提供 antd 的 App 上下文，并把带主题的 message / modal 实例注册到
 * lib/feedback，让全站提示都能继承 ConfigProvider 的主题色。
 */
export default function FeedbackProvider({ children }: { children: React.ReactNode }) {
  return (
    <App>
      <Registrar>{children}</Registrar>
    </App>
  );
}
