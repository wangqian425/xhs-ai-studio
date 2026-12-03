'use client';

import { message as staticMessage, Modal } from 'antd';
import type { ModalFuncProps } from 'antd';
import type { ReactNode } from 'react';

/**
 * 统一的前端轻提示出口。
 *
 * 这里用 antd 的 App 实例（而不是静态 message API），
 * 这样提示框能继承 ConfigProvider 的主题（主色等），
 * 也避免静态 API 在 React 严格模式下丢上下文。
 * 实例由 <FeedbackProvider> 在挂载时注册进来。
 *
 * 下面的接口只声明用到的最小能力，
 * 这样 App 实例（MessageInstance / HookAPI）与静态 API 都能赋值进来。
 */
type MessageApi = {
  success: (content: ReactNode, duration?: number) => void;
  error: (content: ReactNode, duration?: number) => void;
  warning: (content: ReactNode, duration?: number) => void;
  info: (content: ReactNode, duration?: number) => void;
};

type ModalApi = {
  confirm: (config: ModalFuncProps) => unknown;
};

let messageApi: MessageApi = staticMessage;
let modalApi: ModalApi = Modal;

/** 由 <FeedbackProvider> 在挂载时调用，注入带主题的 message / modal 实例 */
export function registerApis(message: MessageApi, modal: ModalApi): void {
  messageApi = message;
  modalApi = modal;
}

/**
 * 同一提示在短时间内重复出现时只弹一次，
 * 避免轮询接口连续失败时把提示刷屏。
 */
const recent = new Map<string, number>();
const DEDUP_WINDOW_MS = 2000;

function dedup(key: string): boolean {
  const now = Date.now();
  const last = recent.get(key);
  if (last !== undefined && now - last < DEDUP_WINDOW_MS) return false;
  recent.set(key, now);
  // 顺手清理过期条目，避免 map 无限增长
  if (recent.size > 50) {
    for (const [k, t] of recent) {
      if (now - t >= DEDUP_WINDOW_MS) recent.delete(k);
    }
  }
  return true;
}

export function toastSuccess(msg: string): void {
  if (!msg || !dedup(`ok:${msg}`)) return;
  messageApi.success(msg);
}

export function toastError(msg: string): void {
  if (!msg || !dedup(`err:${msg}`)) return;
  messageApi.error(msg);
}

export function toastWarning(msg: string): void {
  if (!msg || !dedup(`warn:${msg}`)) return;
  messageApi.warning(msg);
}

export function toastInfo(msg: string): void {
  if (!msg || !dedup(`info:${msg}`)) return;
  messageApi.info(msg);
}

/** 复制到剪贴板，兼容没有 navigator.clipboard 的环境 */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 退回到 execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * 复制并给出反馈。
 * @param text  要复制的文本
 * @param label 用于提示里说明复制了什么，例如「标题」「全文」
 */
export async function copyWithToast(text: string, label = '内容'): Promise<boolean> {
  const empty = !text || !text.trim();
  if (empty) {
    toastWarning(`没有可复制的${label}`);
    return false;
  }
  const ok = await writeClipboard(text);
  if (ok) toastSuccess(`已复制${label}到剪贴板`);
  else toastError(`复制${label}失败，请手动选中文本复制`);
  return ok;
}

/**
 * 破坏性操作（删除等）的二次确认。
 * 返回 Promise<boolean>：确认 -> true，取消 -> false。
 */
export function confirmDanger(opts: {
  title: string;
  content: ReactNode;
  okText?: string;
}): Promise<boolean> {
  return new Promise((resolve) => {
    modalApi.confirm({
      title: opts.title,
      content: opts.content,
      okText: opts.okText ?? '确认删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}
