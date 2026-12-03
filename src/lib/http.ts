
export class HttpError extends Error {
  status: number;
  raw: unknown;
  constructor(message: string, status = 500, raw?: unknown) {
    super(message);
    this.status = status;
    this.raw = raw;
  }
}

/** 把供应商返回的报错翻译成运营看得懂的话 */
export function friendlyError(status: number, raw: unknown): { message: string; fix: string } {
  const body = JSON.stringify(raw ?? {});
  const msg = /"message"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? body.slice(0, 300);
  if (status === 401 || status === 403) return { message: `鉴权失败：${msg}`, fix: '检查 API Key 与 BaseURL 是否匹配该服务商' };
  if (status === 404) return { message: `接口或模型不存在：${msg}`, fix: '检查模型名是否写错、BaseURL 是否含正确的路径前缀' };
  if (status === 429) return { message: '触发供应商限流或额度不足', fix: '降低并发，或换备用供应商' };
  if (status === 400 && /content|审核|sensitive/i.test(body)) {
    return { message: `内容审核不通过：${msg}`, fix: '调整提示词或参考图后重试' };
  }
  if (status >= 500) return { message: `供应商服务异常（${status}）`, fix: '稍后重试或切换备用供应商' };
  return { message: `调用失败：${msg}`, fix: '检查供应商配置后重试' };
}

export async function requestJson<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 120000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      throw new HttpError(`HTTP ${res.status}`, res.status, json);
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function requestForm<T>(
  url: string,
  form: FormData,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 180000);
  try {
    const res = await fetch(url, { ...init, method: 'POST', body: form, signal: controller.signal });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) throw new HttpError(`HTTP ${res.status}`, res.status, json);
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadImage(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new HttpError(`下载图片失败 HTTP ${res.status}`, res.status, null);
  return Buffer.from(await res.arrayBuffer());
}

/** 读取本地/远程图片为 base64 */
export async function toBase64(buf: Buffer, mime = 'image/jpeg'): Promise<string> {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function pick(obj: unknown, path: string): unknown {
  if (!path) return obj;
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}
