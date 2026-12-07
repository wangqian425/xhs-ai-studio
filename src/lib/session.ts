/**
 * 会话令牌：自签名的 HMAC-SHA256 令牌（JWT 风格，但更小）。
 *
 * 不建 Session 表 —— 令牌里带 uid/role/exp，服务端用密钥验签即可。
 * 账号被删/停用后由 auth.ts 回查数据库拦截，令牌本身不需要吊销列表。
 *
 * 本文件必须 edge-safe：middleware 跑在 Edge runtime，
 * 所以只用 WebCrypto（Node 22 与 Edge 都支持），不 import node:crypto。
 */

export const SESSION_COOKIE = 'xhs_session';
export const SESSION_TTL_SEC = 7 * 24 * 3600;

export type SessionPayload = {
  uid: string;
  role: string;
  exp: number;
};

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 签名密钥。
 * 优先 AUTH_SECRET；没配就退回 ENCRYPTION_KEY（那个密钥本来就必须有）。
 */
function secretBytes(): Uint8Array {
  const raw = process.env.AUTH_SECRET || process.env.ENCRYPTION_KEY || '';
  if (!raw) throw new Error('AUTH_SECRET 未配置');
  // 允许 64 位 hex，也接受任意字符串（直接取 UTF-8 字节）
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[i] = parseInt(raw.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  return new TextEncoder().encode(raw);
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    secretBytes() as unknown as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

async function sign(data: string): Promise<string> {
  const key = await hmacKey();
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(data) as unknown as BufferSource,
  );
  return base64UrlEncode(new Uint8Array(mac));
}

/** 签发令牌 */
export async function signSessionToken(
  payload: Omit<SessionPayload, 'exp'> & { exp?: number },
  now = Date.now(),
): Promise<string> {
  const body: SessionPayload = {
    uid: payload.uid,
    role: payload.role,
    exp: payload.exp ?? Math.floor(now / 1000) + SESSION_TTL_SEC,
  };
  const json = JSON.stringify(body);
  const body64 = base64UrlEncode(new TextEncoder().encode(json));
  const sig = await sign(body64);
  return `${body64}.${sig}`;
}

/** 校验令牌：验签 + 检查过期。失败一律返回 null。 */
export async function verifySessionToken(
  token: string | undefined | null,
  now = Date.now(),
): Promise<SessionPayload | null> {
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const body64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);

  let ok = false;
  try {
    const key = await hmacKey();
    ok = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlDecode(sig) as unknown as BufferSource,
      new TextEncoder().encode(body64) as unknown as BufferSource,
    );
  } catch {
    return null;
  }
  if (!ok) return null;

  try {
    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(body64)),
    ) as SessionPayload;
    if (!payload?.uid || !payload?.role) return null;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now) return null;
    return payload;
  } catch {
    return null;
  }
}
