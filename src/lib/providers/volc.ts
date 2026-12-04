import { requestJson } from "@/lib/http";
import type { ImageGenRequest, ImageGenResult, GeneratedImage } from "./types";

interface ArkResponse {
  data?: { url?: string; b64_json?: string }[];
  error?: { message?: string };
}

/**
 * 只有 Seedream 4.0 支持组图参数。
 * Seedream 5.0 pro / 5.0 flash / 5.5 都是「生成单图（不支持配置 sequential_image_generation）」，
 * 给它们传这个字段，方舟会直接返回 HTTP 400。
 */
function supportsSequentialGeneration(model: string): boolean {
  return /seedream-4-0/i.test(model);
}

/** 宽高比 → 提示词里的画面比例描述（方舟推荐用自然语言描述比例） */
const ASPECT_TEXT: Record<string, string> = {
  "1:1": "正方形 1:1",
  "4:3": "横版 4:3",
  "3:4": "竖版 3:4",
  "16:9": "宽屏 16:9",
  "9:16": "竖屏 9:16",
};

/** 下载方舟返回的图片链接，并带回正确的 content-type */
async function fetchImage(url: string): Promise<GeneratedImage> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) {
    throw new Error(`下载生成图片失败 HTTP ${res.status}：${url}`);
  }
  const mime = res.headers.get("content-type") ?? "image/png";
  return { buf: Buffer.from(await res.arrayBuffer()), mime };
}

/** 火山方舟 · 即梦 Seedream：image 支持传多张参考图（URL 或 base64） */
export async function generateVolcImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  req: ImageGenRequest,
): Promise<ImageGenResult> {
  const base = baseUrl.replace(/\/+$/, "");
  const prompt = req.negativePrompt
    ? `${req.prompt}\n\nNegative: ${req.negativePrompt}`
    : req.prompt;

  const body: Record<string, unknown> = {
    model,
    prompt,
    // 方舟推荐：给分辨率档位，比例用自然语言在提示词里说明
    size: "2K",
    response_format: "url",
    watermark: false,
  };

  // 组图参数只有 4.0 支持，其它模型传了会 400
  if (supportsSequentialGeneration(model)) {
    body.sequential_image_generation = "disabled";
  }

  // 提示词里补一句画面比例，保证出图比例和需求一致
  const aspectText = ASPECT_TEXT[req.aspectRatio];
  if (aspectText && !prompt.includes(req.aspectRatio)) {
    body.prompt = `${prompt}\n\n画面比例：${aspectText}。`;
  }

  if (req.refs.length > 0) {
    body.image = req.refs.map(
      (ref) => `data:${ref.mime};base64,${ref.buf.toString("base64")}`,
    );
  }
  if (req.seed) body.seed = Number(req.seed) || undefined;

  const json = await requestJson<ArkResponse>(`${base}/images/generations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    timeoutMs: 240000,
  });

  const images: GeneratedImage[] = [];
  for (const item of json.data ?? []) {
    if (item.b64_json) {
      images.push({
        buf: Buffer.from(item.b64_json, "base64"),
        mime: "image/png",
      });
    } else if (item.url) {
      // response_format=url 时方舟返回下载链接，链接 24 小时后失效，必须立刻取回
      images.push(await fetchImage(item.url));
    }
  }
  return { images, raw: json, cost: 0 };
}
