import { pick, requestJson } from '@/lib/http';
import type { ImageGenRequest, ImageGenResult, GeneratedImage } from './types';

export type CustomRequestTemplate = {
  /** JSON 模板，值里可用 {{prompt}} {{negative}} {{images}} {{aspect}} {{model}} {{count}} {{seed}} */
  body?: unknown;
  headers?: Record<string, string>;
  path?: string;
};

/** 自定义 HTTP 协议：用户自己描述请求体结构，平台按模板渲染 */
export async function generateCustomImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  req: ImageGenRequest,
  template: CustomRequestTemplate,
  responseJsonPath: string,
): Promise<ImageGenResult> {
  const base = baseUrl.replace(/\/+$/, '');
  const path = (template.path ?? '/images/generations').replace(/^\//, '');
  const imagesPayload = req.refs.map((ref) => `data:${ref.mime};base64,${ref.buf.toString('base64')}`);

  const raw = JSON.stringify(template.body ?? {});
  const rendered = raw
    .replace(/"\{\{prompt\}\}"/g, JSON.stringify(req.prompt))
    .replace(/"\{\{negative\}\}"/g, JSON.stringify(req.negativePrompt ?? ''))
    .replace(/"\{\{aspect\}\}"/g, JSON.stringify(req.aspectRatio))
    .replace(/"\{\{model\}\}"/g, JSON.stringify(model))
    .replace(/"\{\{count\}\}"/g, String(req.count))
    .replace(/"\{\{seed\}\}"/g, JSON.stringify(req.seed ?? ''))
    .replace(/"\{\{images\}\}"/g, JSON.stringify(imagesPayload));

  let body: unknown;
  try {
    body = JSON.parse(rendered);
  } catch {
    body = { prompt: req.prompt, image: imagesPayload, aspect_ratio: req.aspectRatio, model };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  for (const [k, v] of Object.entries(template.headers ?? {})) headers[k] = v;

  const json = await requestJson<unknown>(`${base}/${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    timeoutMs: 240000,
  });

  const found = pick(json, responseJsonPath || 'data.0.url');
  const images: GeneratedImage[] = [];
  if (typeof found === 'string') {
    if (found.startsWith('data:')) {
      const b64 = found.split(',')[1] ?? '';
      images.push({ buf: Buffer.from(b64, 'base64'), mime: 'image/png' });
    } else {
      const res = await fetch(found);
      if (res.ok) images.push({ buf: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') ?? 'image/png' });
    }
  } else if (Array.isArray(found)) {
    for (const item of found) {
      if (typeof item === 'string') {
        const res = await fetch(item);
        if (res.ok) images.push({ buf: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') ?? 'image/png' });
      }
    }
  }

  return { images, raw: json, cost: 0 };
}
