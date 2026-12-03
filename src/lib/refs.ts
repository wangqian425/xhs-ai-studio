import path from 'node:path';
import { storage } from '@/lib/storage';
import { downloadImage } from '@/lib/http';

const LOCAL_PREFIX = '/api/files/';

/** 把参考图 URL 读成 buffer：本地存储直接读文件，远程走 HTTP */
export async function loadRef(url: string): Promise<{ buf: Buffer; mime: string }> {
  if (url.startsWith(LOCAL_PREFIX)) {
    const key = url.slice(LOCAL_PREFIX.length);
    const buf = await storage.read(key);
    const mime = mimeOf(key);
    return { buf, mime };
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`参考图下载失败：${url}`);
  const type = res.headers.get('content-type') ?? 'image/jpeg';
  return { buf: Buffer.from(await res.arrayBuffer()), mime: type };
}

export function mimeOf(key: string): string {
  const ext = path.extname(key).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

export { downloadImage };
