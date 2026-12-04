export class HttpError extends Error {
  status: number;
  raw: unknown;
  constructor(message: string, status = 500, raw?: unknown) {
    super(message);
    this.status = status;
    this.raw = raw;
  }
}

/**
 * 从供应商返回体里挖出「真正的错误原因」。
 *
 * 各家返回结构不一样，方舟是 { error: { message } }，
 * OpenAI 兼容是 { error: { message } } 或 { message }，
 * 有些中转站直接返回纯文本。这里逐个尝试，全部取不到再退回原文。
 */
export function extractProviderMessage(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw !== 'object') return String(raw);

  const obj = raw as Record<string, unknown>;

  // { error: { message } } / { error: { msg } } / { error: "..." }
  const err = obj.error;
  if (typeof err === 'string' && err.trim()) return err.trim();
  if (err && typeof err === 'object') {
    const eo = err as Record<string, unknown>;
    for (const key of ['message', 'msg', 'detail', 'description']) {
      const v = eo[key];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }

  // { message: "..." } / { msg: "..." } / { detail: "..." }
  for (const key of ['message', 'msg', 'detail', 'description', 'error_message']) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }

  // { error: { message: { content: [...] } } } 之类嵌套结构，兜底转字符串
  const text = JSON.stringify(raw);
  return text && text !== '{}' ? text : '';
}

/**
 * 把供应商返回的报错翻译成运营看得懂的话。
 * 返回的 message 一定带上供应商的原始报错全文，不再只给一个状态码。
 */
export function friendlyError(status: number, raw: unknown): { message: string; fix: string } {
  const detail = extractProviderMessage(raw);
  const msg = detail || `供应商未返回具体错误信息（HTTP ${status}）`;

  if (status === 401 || status === 403) {
    return { message: `鉴权失败：${msg}`, fix: '检查 API Key 与 BaseURL 是否匹配该服务商' };
  }
  if (status === 404) {
    return { message: `接口或模型不存在：${msg}`, fix: '检查模型名是否写错、BaseURL 是否含正确的路径前缀' };
  }
  if (status === 429) {
    return { message: `触发供应商限流或额度不足：${msg}`, fix: '降低并发，或换备用供应商' };
  }
  if (status === 400 || status === 422) {
    if (/content|审核|sensitive|违规/i.test(msg)) {
      return { message: `内容审核不通过：${msg}`, fix: '调整提示词或参考图后重试' };
    }
    return { message: `请求参数被拒绝：${msg}`, fix: '检查请求参数与模型是否匹配（如分辨率档位、组图参数、参考图张数）' };
  }
  if (status >= 500) {
    return { message: `供应商服务异常（${status}）：${msg}`, fix: '稍后重试或切换备用供应商' };
  }
  return { message: `调用失败（${status}）：${msg}`, fix: '检查供应商配置后重试' };
}

/** 组装一条完整的错误文本：状态码 + 供应商原始报错 + 排查建议 */
export function buildErrorText(err: unknown): { message: string; fix: string; status?: number; detail: string } {
  if (err instanceof HttpError) {
    const detail = extractProviderMessage(err.raw);
    const friendly = friendlyError(err.status, err.raw);
    return {
      message: friendly.message,
      fix: friendly.fix,
      status: err.status,
      detail,
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { message, fix: '', status: undefined, detail: message };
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
      throw new HttpError(errorText(res.status, json), res.status, json);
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
    if (!res.ok) throw new HttpError(errorText(res.status, json), res.status, json);
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

/** 状态码 + 供应商原始报错拼成一条可读的异常文本 */
function errorText(status: number, raw: unknown): string {
  const detail = extractProviderMessage(raw);
  return detail ? `HTTP ${status}：${detail}` : `HTTP ${status}`;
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
