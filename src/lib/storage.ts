import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { STORAGE_ROOT } from './storageRoot';

export interface StorageAdapter {
  put(key: string, buf: Buffer, mime?: string): Promise<string>;
  url(key: string): string;
  read(key: string): Promise<Buffer>;
  /** 删除本地文件；文件不存在时静默成功 */
  remove(key: string): Promise<void>;
}

class LocalStorage implements StorageAdapter {
  private dir = STORAGE_ROOT;

  async ensure() {
    await fs.mkdir(this.dir, { recursive: true });
  }

  async put(key: string, buf: Buffer) {
    await this.ensure();
    const target = path.join(this.dir, key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buf);
    return `/api/files/${key}`;
  }

  url(key: string) {
    return `/api/files/${key}`;
  }

  async read(key: string) {
    return fs.readFile(path.join(this.dir, key));
  }

  async remove(key: string) {
    // 防止 key 越界删除到存储根目录之外
    const target = path.resolve(this.dir, key);
    const relative = path.relative(this.dir, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return;
    await fs.rm(target, { force: true });
  }
}

export const storage: StorageAdapter = new LocalStorage();

/**
 * 根据素材 URL 反推存储 key 并删除文件。
 * 远程 URL（供应商返回的直链）不在本地存储里，直接跳过。
 */
export async function removeStoredFile(url: string): Promise<void> {
  if (!url) return;
  const prefix = '/api/files/';
  if (!url.startsWith(prefix)) return;
  await storage.remove(url.slice(prefix.length));
}


/** 保存上传/生成的图片：统一裁成目标画幅、剥离 EXIF、生成缩略图 */
export async function saveImage(
  buf: Buffer,
  opts: { prefix?: string; aspect?: string; maxWidth?: number } = {},
): Promise<{ url: string; thumbUrl: string; width: number; height: number; hash: string }> {
  const prefix = opts.prefix ?? 'img';
  const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);

  const meta = await sharp(buf).metadata();
  const target = opts.aspect ?? '3:4';
  const ratio = ratioOf(target);
  const maxWidth = opts.maxWidth ?? 1242;

  let source = sharp(buf).rotate();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width && height && ratio) {
    const current = width / height;
    const cropped =
      current > ratio
        ? (() => {
            const w = Math.round(height * ratio);
            return { left: Math.round((width - w) / 2), top: 0, width: w, height };
          })()
        : (() => {
            const h = Math.round(width / ratio);
            return { left: 0, top: Math.round((height - h) / 2), width, height: h };
          })();
    source = sharp(buf).rotate().extract(cropped);
  }

  const resized = source.resize({ width: maxWidth, withoutEnlargement: true });
  const jpeg = await resized.jpeg({ quality: 92 }).toBuffer();
  const url = await storage.put(`${prefix}/${hash}.jpg`, jpeg);

  const thumb = await sharp(jpeg).resize({ width: 360, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  const thumbUrl = await storage.put(`${prefix}/thumb/${hash}.jpg`, thumb);

  const final = await sharp(jpeg).metadata();
  return { url, thumbUrl, width: final.width ?? 0, height: final.height ?? 0, hash };
}

export function ratioOf(aspect?: string): number | null {
  if (!aspect) return null;
  const [w, h] = aspect.split(':').map((n) => Number(n));
  if (!w || !h) return null;
  return w / h;
}
