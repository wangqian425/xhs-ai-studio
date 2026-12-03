'use client';

import JSZip from 'jszip';
import { toastError, toastSuccess, toastWarning } from '@/lib/feedback';

/** 参与图片操作的最小资产信息 */
export type ImageAsset = {
  id: string;
  url: string;
  thumbUrl?: string | null;
  sourceName?: string | null;
};

/** 与服务端 src/app/api/uploads/route.ts 的限制保持一致 */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

async function fetchBlob(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`读取图片失败（HTTP ${res.status}）`);
  return res.blob();
}

function triggerDownload(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // 稍后回收，避免下载还没开始就失效
  setTimeout(() => URL.revokeObjectURL(href), 4000);
}

/** 从图片文件名里推断扩展名，拿不到就用 jpg */
function extOf(url: string, fallback = 'jpg'): string {
  const m = /\.(png|jpe?g|webp)(?:$|[?#])/i.exec(url);
  return m ? m[1].toLowerCase() : fallback;
}

/** 去掉不适合做文件名的字符 */
function safeName(name: string, fallback = '图片'): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned || fallback;
}

/**
 * 把站内相对路径转成可直接分享的绝对地址。
 *
 * 数据库里存的是 `/api/files/xxx.jpg` 这类相对路径，
 * 直接复制出去别人打不开，必须带上当前的域名。
 * 已经是绝对地址（http/https 开头、或供应商返回的外部直链）则原样返回。
 */
export function toAbsoluteUrl(url: string): string {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (typeof window === 'undefined') return url;
  try {
    return new URL(url, window.location.origin).toString();
  } catch {
    return url;
  }
}

/**
 * 把图片复制到系统剪贴板（以 PNG 形式）。
 *
 * Chromium / Firefox 支持写入图片，Safari 不支持，
 * 这种情况会给出可执行的替代建议，而不是静默失败。
 */
export async function copyImageToClipboard(url: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const clipboard = navigator.clipboard;
  if (!clipboard?.write || typeof ClipboardItem === 'undefined') {
    toastWarning('当前浏览器不支持复制图片，请改用「下载图片」');
    return false;
  }

  try {
    const blob = await fetchBlob(url);
    // 剪贴板图片统一转成 PNG，兼容性最好
    const png = await toPngBlob(blob);
    await clipboard.write([new ClipboardItem({ 'image/png': png })]);
    toastSuccess('图片已复制到剪贴板，可直接粘贴到聊天窗口');
    return true;
  } catch (err) {
    toastError(`${clipboardErrorHint(err)}，请改用「下载图片」`);
    return false;
  }
}

/** 把浏览器的原始报错翻译成用户能懂的一句话 */
function clipboardErrorHint(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'NotAllowedError' || /permission denied/i.test(msg)) {
    return '复制图片失败：浏览器拒绝了剪贴板权限';
  }
  if (/not focused/i.test(msg)) {
    return '复制图片失败：页面未处于激活状态，请先点击一下页面';
  }
  if (/not supported|unsupported/i.test(msg)) {
    return '复制图片失败：当前浏览器不支持复制图片';
  }
  const detail = err instanceof Error ? err.message : '未知错误';
  return `复制图片失败：${detail}`;
}

/** 任意图片格式转 PNG（先解码再画到 canvas） */
async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;

  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 canvas');
    ctx.drawImage(bitmap, 0, 0);
    const png = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!png) throw new Error('图片格式转换失败');
    return png;
  } finally {
    bitmap.close?.();
  }
}

/** 下载单张图片到本地 */
export async function downloadImage(url: string, filename?: string): Promise<boolean> {
  try {
    const blob = await fetchBlob(url);
    const name = filename
      ? safeName(filename)
      : `图片-${Date.now()}.${extOf(url)}`;
    triggerDownload(blob, name);
    toastSuccess(`已下载 ${name}`);
    return true;
  } catch (err) {
    const detail = err instanceof Error ? err.message : '未知错误';
    toastError(`下载图片失败：${detail}`);
    return false;
  }
}

/**
 * 把多张图片打包成 ZIP 下载。
 * extraText 会额外写成一份 txt（用于携带笔记文案）。
 */
export async function downloadAssetsAsZip(
  assets: ImageAsset[],
  zipName: string,
  extraText?: { filename: string; content: string },
): Promise<boolean> {
  if (!assets.length) {
    toastWarning('没有可下载的图片');
    return false;
  }

  try {
    const zip = new JSZip();
    const used = new Set<string>();
    for (const asset of assets) {
      const blob = await fetchBlob(asset.url);
      const ext = extOf(asset.url);
      const base = safeName(asset.sourceName ?? '', `图片${used.size + 1}`);
      // 去掉原始扩展名再拼新的，避免出现 图1.jpg.jpg
      const stem = base.replace(/\.(png|jpe?g|webp)$/i, '') || `图片${used.size + 1}`;
      let name = `${stem}.${ext}`;
      let i = 2;
      while (used.has(name)) name = `${stem}-${i++}.${ext}`;
      used.add(name);
      zip.file(name, blob);
    }

    if (extraText?.content) {
      zip.file(safeName(extraText.filename, '文案.txt'), extraText.content);
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    const name = safeName(zipName, '图片打包').endsWith('.zip')
      ? safeName(zipName, '图片打包')
      : `${safeName(zipName, '图片打包')}.zip`;
    triggerDownload(blob, name);
    toastSuccess(`已打包 ${assets.length} 张图片并开始下载`);
    return true;
  } catch (err) {
    const detail = err instanceof Error ? err.message : '未知错误';
    toastError(`打包下载失败：${detail}`);
    return false;
  }
}
