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


/**
 * 保存上传/生成的图片。
 *
 * aspect 的语义：
 *   '3:4' 等 —— 居中裁剪成该画幅（成片用，保证输出比例一致）
 *   null     —— **不裁剪**，只做 EXIF 校正 + 尺寸上限（上传的参考图 / 产品图用）
 *
 * 为什么上传图不裁剪：
 *   上传的背景图与产品图是**喂给模型的原始素材**，裁掉的每一像素都是信息损失。
 *   比如一件长款外套，裁成 3:4 会把下摆切掉；产品图被裁会直接拉低白底转换后的
 *   保真度 —— 而保真度正是这个系统的核心卖点。
 *   所以上传一律保留原图比例，只限制最大边长，避免手机大图把存储撑爆。
 *
 * 另注：EXIF 旋转要放在读尺寸之前。
 *   手机竖拍的照片 EXIF 里标着旋转 90°，rotate() 之后宽高会互换 ——
 *   如果按未旋转的尺寸去算裁剪区域，裁出来就是错的。
 */
export async function saveImage(
  buf: Buffer,
  opts: { prefix?: string; aspect?: string | null; maxWidth?: number } = {},
): Promise<{ url: string; thumbUrl: string; width: number; height: number; hash: string }> {
  const prefix = opts.prefix ?? 'img';
  const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);

  // 先按 EXIF 旋正，再读尺寸 —— 顺序不能反
  const source = sharp(buf).rotate();
  const meta = await source.metadata();

  const target = opts.aspect ?? null;
  const ratio = ratioOf(target);
  // 上限放宽到 2000：1242 对手机原图（常见 3000px+）压缩太狠，
  // 产品细节（走线、Logo、纹理）在缩放后会糊掉。
  const maxWidth = opts.maxWidth ?? 2000;

  let pipeline = source;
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
    pipeline = sharp(buf).rotate().extract(cropped);
  }

  const resized = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
  const jpeg = await resized.jpeg({ quality: 92 }).toBuffer();
  const url = await storage.put(`${prefix}/${hash}.jpg`, jpeg);

  const thumb = await sharp(jpeg).resize({ width: 360, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  const thumbUrl = await storage.put(`${prefix}/thumb/${hash}.jpg`, thumb);

  const final = await sharp(jpeg).metadata();
  return { url, thumbUrl, width: final.width ?? 0, height: final.height ?? 0, hash };
}

export function ratioOf(aspect?: string | null): number | null {
  if (!aspect) return null;
  const [w, h] = aspect.split(':').map((n) => Number(n));
  if (!w || !h) return null;
  return w / h;
}
