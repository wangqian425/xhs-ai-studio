import { requestForm, requestJson, HttpError } from '@/lib/http';
import { aspectToSize, type ImageGenRequest, type ImageGenResult, type GeneratedImage } from './types';

interface OpenAIImageResponse {
  data?: { b64_json?: string; url?: string }[];
}

/**
 * OpenAI 兼容协议：
 *   有参考图 → POST {base}/images/edits（multipart）
 *   无参考图 → POST {base}/images/generations（json）
 */
export async function generateOpenAIImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  req: ImageGenRequest,
): Promise<ImageGenResult> {
  const base = baseUrl.replace(/\/+$/, '');
  const size = aspectToSize(req.aspectRatio);
  const prompt = req.negativePrompt ? `${req.prompt}\n\nAvoid: ${req.negativePrompt}` : req.prompt;

  let json: OpenAIImageResponse;
  if (req.refs.length > 0) {
    const form = new FormData();
    form.set('model', model);
    form.set('prompt', prompt);
    form.set('size', size);
    form.set('n', String(req.count));
    form.set('response_format', 'b64_json');
    for (const ref of req.refs) {
      const blob = new Blob([new Uint8Array(ref.buf)], { type: ref.mime });
      form.append('image[]', blob, 'ref.png');
    }
    try {
      json = await requestForm<OpenAIImageResponse>(`${base}/images/edits`, form, {
        headers: { Authorization: `Bearer ${apiKey}` },
        timeoutMs: 240000,
      });
    } catch (err) {
      // 部分中转站只支持单图字段名，退回单图模式
      if (err instanceof HttpError && err.status === 400 && req.refs.length > 1) {
        const single = new FormData();
        single.set('model', model);
        single.set('prompt', prompt);
        single.set('size', size);
        single.set('n', String(req.count));
        single.set('response_format', 'b64_json');
        const blob = new Blob([new Uint8Array(req.refs[0].buf)], { type: req.refs[0].mime });
        single.append('image', blob, 'ref.png');
        json = await requestForm<OpenAIImageResponse>(`${base}/images/edits`, single, {
          headers: { Authorization: `Bearer ${apiKey}` },
          timeoutMs: 240000,
        });
      } else {
        throw err;
      }
    }
  } else {
    json = await requestJson<OpenAIImageResponse>(`${base}/images/generations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, size, n: req.count, response_format: 'b64_json' }),
      timeoutMs: 240000,
    });
  }

  return { images: parseOpenAIImages(json), raw: json, cost: 0 };
}

export function parseOpenAIImages(json: OpenAIImageResponse): GeneratedImage[] {
  const out: GeneratedImage[] = [];
  for (const item of json.data ?? []) {
    if (item.b64_json) {
      out.push({ buf: Buffer.from(item.b64_json, 'base64'), mime: 'image/png' });
    }
  }
  return out;
}
