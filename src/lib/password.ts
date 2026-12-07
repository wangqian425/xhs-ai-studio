import crypto from 'node:crypto';

/**
 * 密码哈希。
 *
 * 用 Node 内置的 scrypt，不引第三方依赖（bcrypt 等）。
 * 存储格式：scrypt$<salt-hex>$<hash-hex>
 *
 * 单独成文件的原因：prisma/seed.ts 也要用，
 * 不能从 auth.ts 里 import（那会连带引入 prisma 客户端与 cookies）。
 */

const KEYLEN = 64;
const SALT_BYTES = 16;
// scrypt 的成本参数。N=16384 在 1.7G 内存的小机器上也只占几十 MB。
const PARAMS = { N: 16384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = crypto.scryptSync(password, salt, KEYLEN, PARAMS);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!password || !stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (salt.length === 0 || expected.length === 0) return false;
  try {
    const actual = crypto.scryptSync(password, salt, expected.length, PARAMS);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * 密码强度校验：至少 8 位，且同时包含字母和数字。
 * 够用即可 —— 这是内部工具，不是对外注册的公众系统。
 */
export function checkPasswordStrength(password: string): string | null {
  if (!password || password.length < 8) return '密码至少 8 位';
  if (password.length > 128) return '密码过长（最多 128 位）';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return '密码需同时包含字母和数字';
  }
  return null;
}
