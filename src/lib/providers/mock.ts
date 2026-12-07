import sharp from 'sharp';
import type { ImageGenRequest, ImageGenResult, GeneratedImage } from './types';

/**
 * 演示供应商：不调用任何外部 API，用 sharp 画一张占位图。
 * 用途：本地无 Key 时跑通全链路、给 UI 联调与验收用。
 */
export async function generateMockImage(req: ImageGenRequest): Promise<ImageGenResult> {
  // 按请求的画幅出图，这样本地演示能看出画幅切换是否生效
  const { width, height } = mockSize(req.aspectRatio);
  const palette: [number, number, number][] = [
    [236, 224, 214],
    [214, 226, 236],
    [230, 236, 220],
    [240, 224, 232],
  ];
  const base = palette[Math.abs(hash(req.prompt)) % palette.length];

  const phoneW = Math.round(width * 0.26);
  const phoneH = Math.round(height * 0.39);
  const phone = await sharp({
    create: { width: phoneW, height: phoneH, channels: 3, background: { r: 40, g: 42, b: 48 } },
  })
    .composite([
      {
        input: Buffer.from(
          `<svg width="${phoneW}" height="${phoneH}"><rect x="${Math.round(phoneW * 0.12)}" y="${Math.round(phoneH * 0.06)}" width="${Math.round(phoneW * 0.76)}" height="${Math.round(phoneH * 0.28)}" rx="24" fill="#6b6f78"/></svg>`,
        ),
        top: 0,
        left: 0,
      },
    ])
    .png()
    .toBuffer();

  const body = await sharp({
    create: { width, height, channels: 3, background: { r: base[0], g: base[1], b: base[2] } },
  })
    .composite([
      { input: phone, top: Math.round(height * 0.28), left: Math.round((width - phoneW) / 2) },
    ])
    .jpeg({ quality: 88 })
    .toBuffer();

  const images: GeneratedImage[] = [{ buf: body, mime: 'image/jpeg' }];
  return { images, raw: { mock: true, refs: req.refs.length, prompt: req.prompt.slice(0, 80) }, cost: 0 };
}

/** 画幅 → 占位图尺寸（长边约 1656） */
function mockSize(aspect: string): { width: number; height: number } {
  switch (aspect) {
    case '1:1':
      return { width: 1400, height: 1400 };
    case '4:3':
      return { width: 1656, height: 1242 };
    case '16:9':
      return { width: 1656, height: 932 };
    case '9:16':
      return { width: 932, height: 1656 };
    case '3:4':
    default:
      return { width: 1242, height: 1656 };
  }
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return h;
}
