import { requestJson } from '@/lib/http';
import type { ImageGenRequest, ImageGenResult, GeneratedImage } from './types';

interface GeminiResponse {
  candidates?: {
    content?: { parts?: GeminiPart[] };
  }[];
  error?: { message?: string };
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
}

/** Google GenAI（Gemini 图像模型） */
export async function generateGeminiImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  req: ImageGenRequest,
): Promise<ImageGenResult> {
  const base = baseUrl.replace(/\/+$/, '');
  const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${apiKey}`;

  const parts: Record<string, unknown>[] = [
    { text: req.negativePrompt ? `${req.prompt}\n\nDo not include: ${req.negativePrompt}` : req.prompt },
  ];
  for (const ref of req.refs) {
    parts.push({
      inline_data: {
        mime_type: ref.mime,
        data: ref.buf.toString('base64'),
      },
    });
  }

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: req.aspectRatio },
    },
  };

  let json: GeminiResponse;
  try {
    json = await requestJson<GeminiResponse>(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: 240000,
    });
  } catch (err) {
    // 部分模型不接受 imageConfig，退化为不带画幅配置
    if (err instanceof Error && /imageConfig|aspect/i.test(err.message)) {
      json = await requestJson<GeminiResponse>(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts }] }),
        timeoutMs: 240000,
      });
    } else {
      throw err;
    }
  }

  const images: GeneratedImage[] = [];
  for (const cand of json.candidates ?? []) {
    for (const part of cand.content?.parts ?? []) {
      const inline = part.inlineData ?? part.inline_data;
      const data = inline?.data;
      if (data) {
        const mime = (part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? 'image/png') as string;
        images.push({ buf: Buffer.from(data, 'base64'), mime });
      }
    }
  }

  return { images, raw: json, cost: 0 };
}
