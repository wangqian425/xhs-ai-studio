import crypto from 'node:crypto';

const ALGO = 'aes-256-gcm';

function key(): Buffer {
  const raw = process.env.ENCRYPTION_KEY ?? '';
  if (!raw) throw new Error('ENCRYPTION_KEY 未配置');
  const buf = Buffer.from(raw, 'hex');
  if (buf.length !== 32) throw new Error('ENCRYPTION_KEY 必须是 32 字节 hex（64 个字符）');
  return buf;
}

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join('.');
}

export function decryptSecret(payload: string): string {
  if (!payload) return '';
  try {
    const [iv, tag, data] = payload.split('.');
    const decipher = crypto.createDecipheriv(ALGO, key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function maskSecret(plain: string): string {
  if (!plain) return '';
  return plain.length <= 4 ? '****' : `${plain.slice(0, 2)}****${plain.slice(-2)}`;
}
