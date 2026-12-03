'use client';

import { toastError, toastSuccess } from '@/lib/feedback';

export class ApiError extends Error {
  /** 后端返回的业务码（0 为成功） */
  code: number;
  /** HTTP 状态码 */
  status: number;
  /** 信封里的 data 字段 */
  data: unknown;

  constructor(message: string, code: number, status: number, data: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

type Envelope<T> = { code?: number; msg?: string; data?: T };

type Options = {
  /**
   * 是否自动弹提示。
   * - 不传：写操作（POST/PATCH/DELETE）成功与失败都提示；GET 只在失败时提示
   * - true / false：强制开启 / 关闭
   */
  toast?: boolean;
};

function parse<T>(text: string, status: number): Envelope<T> & { data: T } {
  let body: unknown = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { msg: text };
    }
  }
  // 后端统一信封 { code, msg, data }；个别接口可能直接返回裸对象，做兼容
  if (body && typeof body === 'object' && 'data' in (body as Record<string, unknown>)) {
    const env = body as Envelope<T>;
    return { ...env, data: env.data as T };
  }
  return { code: status >= 200 && status < 300 ? 0 : status, msg: '', data: body as T };
}

async function request<T>(
  url: string,
  init: RequestInit,
  opts: Options,
  isMutation: boolean,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    const err = new ApiError('网络异常，请检查服务是否在运行', -1, 0);
    if (opts.toast !== false) toastError(err.message);
    throw err;
  }

  const text = await res.text();
  const env = parse<T>(text, res.status);
  const ok = res.ok && (env.code ?? 0) === 0;

  if (!ok) {
    const msg = env.msg || `请求失败（HTTP ${res.status}）`;
    const err = new ApiError(msg, env.code ?? res.status, res.status, env.data);
    if (opts.toast !== false) toastError(msg);
    throw err;
  }

  // GET 是后台轮询/加载，成功不打扰用户；写操作需要明确反馈
  const autoToast = opts.toast ?? isMutation;
  if (autoToast && env.msg) toastSuccess(env.msg);
  return env.data;
}

export async function apiGet<T>(url: string, opts: Options = {}): Promise<T> {
  return request<T>(url, { cache: 'no-store' }, opts, false);
}

export async function apiPost<T>(url: string, body?: unknown, opts: Options = {}): Promise<T> {
  return request<T>(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    opts,
    true,
  );
}

export async function apiPatch<T>(url: string, body: unknown, opts: Options = {}): Promise<T> {
  return request<T>(
    url,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    opts,
    true,
  );
}

export async function apiDelete<T>(url: string, opts: Options = {}): Promise<T> {
  return request<T>(url, { method: 'DELETE' }, opts, true);
}

export async function uploadFiles(
  url: string,
  files: File[],
  fields: Record<string, string> = {},
  opts: Options = {},
): Promise<{ assets: { id: string; url: string; thumbUrl: string; width: number; height: number; role: string; sourceName: string }[] }> {
  const form = new FormData();
  for (const f of files) form.append('file', f);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return request<{ assets: { id: string; url: string; thumbUrl: string; width: number; height: number; role: string; sourceName: string }[] }>(
    url,
    { method: 'POST', body: form },
    opts,
    true,
  );
}
