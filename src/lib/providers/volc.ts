import { requestJson } from "@/lib/http";
import type { ImageGenRequest, ImageGenResult, GeneratedImage } from "./types";

interface ArkResponse {
  data?: { url?: string; b64_json?: string }[];
  error?: { message?: string };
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
    size: "2K",
    response_format: "url",
    sequential_image_generation: "disabled",
    watermark: false,
  };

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
    if (item.b64_json)
      images.push({
        buf: Buffer.from(item.b64_json, "base64"),
        mime: "image/png",
      });
  }
  return { images, raw: json, cost: 0 };
}
