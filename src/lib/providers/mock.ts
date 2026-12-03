import sharp from 'sharp';
import type { ImageGenRequest, ImageGenResult, GeneratedImage } from './types';

/**
 * 演示供应商：不调用任何外部 API，用 sharp 画一张占位图。
 * 用途：本地无 Key 时跑通全链路、给 UI 联调与验收用。
 */
export async function generateMockImage(req: ImageGenRequest): Promise<ImageGenResult> {
  const width = 1242;
  const height = 1656;
  const palette: [number, number, number][] = [
    [236, 224, 214],
    [214, 226, 236],
    [230, 236, 220],
    [240, 224, 232],
  ];
  const base = palette[Math.abs(hash(req.prompt)) % palette.length];

  const phone = await sharp({
    create: { width: 320, height: 640, channels: 3, background: { r: 40, g: 42, b: 48 } },
  })
    .composite([
      { input: Buffer.from(`<svg width="320" height="640"><rect x="40" y="40" width="240" height="180" rx="24" fill="#6b6f78"/></svg>`), top: 0, left: 0 },
    ])
    .png()
    .toBuffer();

  const body = await sharp({
    create: { width, height, channels: 3, background: { r: base[0], g: base[1], b: base[2] } },
  })
    .composite([{ input: phone, top: Math.round(height * 0.28), left: Math.round((width - 320) / 2) }])
    .jpeg({ quality: 88 })
    .toBuffer();

  const images: GeneratedImage[] = [{ buf: body, mime: 'image/jpeg' }];
  return { images, raw: { mock: true, refs: req.refs.length, prompt: req.prompt.slice(0, 80) }, cost: 0 };
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return h;
}
