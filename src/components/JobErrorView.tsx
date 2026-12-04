'use client';

import { Alert } from 'antd';

/** 任务失败信息：结构由 worker 落库，message 一定包含供应商的完整原始报错 */
export type JobError = {
  message?: string;
  /** 排查建议 */
  fix?: string;
  /** 供应商 HTTP 状态码 */
  status?: number;
  /** 供应商返回的原始报错全文 */
  detail?: string;
} | null;

/**
 * 展示任务的失败原因。
 * 完整展示：状态码、供应商原始报错全文、排查建议。
 */
export default function JobErrorView({ error }: { error?: JobError }) {
  if (!error || !error.message) return null;

  const detail = error.detail && error.detail !== error.message ? error.detail : '';

  return (
    <Alert
      type="error"
      showIcon
      style={{ marginBottom: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
      message={
        <div>
          {error.status ? (
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              调用失败（HTTP {error.status}）
            </div>
          ) : null}
          <div>{error.message}</div>
          {detail ? (
            <div style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>
              供应商原始报错：{detail}
            </div>
          ) : null}
          {error.fix ? (
            <div style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>
              排查建议：{error.fix}
            </div>
          ) : null}
        </div>
      }
    />
  );
}
