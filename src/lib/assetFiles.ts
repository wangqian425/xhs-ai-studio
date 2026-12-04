import { prisma } from '@/lib/db';
import { removeStoredFile } from '@/lib/storage';

/**
 * 素材文件的引用计数清理。
 *
 * 背景：图片文件名按内容 hash 生成（见 storage.ts 的 saveImage），
 * 所以同一张图被上传两次时，两个 Asset 记录会指向同一个文件。
 * 直接按记录删文件，会把「另一条记录还在用」的文件删掉，
 * 页面上就会突然出现裂图。
 *
 * 因此统一走这里：先删数据库记录，再检查这个文件是否还有人引用，
 * 没人引用了才真正删磁盘文件。
 */

/** 收集一批素材涉及的全部文件地址（原图 + 缩略图） */
export function collectAssetFiles(
  assets: { url: string; thumbUrl?: string | null }[],
): string[] {
  const urls = new Set<string>();
  for (const a of assets) {
    if (a.url) urls.add(a.url);
    if (a.thumbUrl) urls.add(a.thumbUrl);
  }
  return [...urls];
}

/**
 * 删除数据库记录后，清理不再被任何素材引用的文件。
 * 调用顺序必须是「先删记录，再调这个函数」。
 */
export async function removeUnreferencedFiles(urls: string[]): Promise<void> {
  for (const url of urls) {
    if (!url) continue;
    const stillUsed = await prisma.asset.count({
      where: { OR: [{ url }, { thumbUrl: url }] },
    });
    if (stillUsed === 0) await removeStoredFile(url);
  }
}
