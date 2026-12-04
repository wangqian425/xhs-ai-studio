import { requestJson } from '@/lib/http';
import { storage } from '@/lib/storage';
import { resolveTextModel } from '@/lib/textModel';

/**
 * 可选的「看图」能力。
 *
 * 有视觉模型时，把生成的成片转成一段简短描述（服装、配色、场景、姿势），
 * 文案模型据此来写，出来的内容才能真正贴着图片走。
 *
 * 没配置视觉模型时整个模块直接跳过，不影响主链路。
 *
 * 凭证来源：
 *   1. VISION_API_BASE_URL + VISION_API_KEY + VISION_MODEL（显式配置）
 *   2. 只配了 VISION_MODEL 时，复用「生图供应商」里已填好的那个 Key（换个模型名即可）
 *   3. 都没配 → 复用文案模型本身：现在的对话模型大多本身就是多模态
 *      （方舟的豆包 / DeepSeek / Kimi 都能看图），省得再单独配一套
 */

type VisionResponse = {
  choices?: { message?: { content?: string } }[];
};

type VisionConfig = { baseUrl: string; apiKey: string; model: string };

let cached: VisionConfig | null = null;
let resolved = false;

async function config(): Promise<VisionConfig | null> {
  if (resolved) return cached;
  resolved = true;

  const envModel = process.env.VISION_MODEL?.trim();
  if (envModel) {
    const envBase = process.env.VISION_API_BASE_URL?.trim();
    const envKey = process.env.VISION_API_KEY?.trim();
    if (envBase && envKey) {
      cached = { baseUrl: envBase.replace(/\/+$/, ''), apiKey: envKey, model: envModel };
      return cached;
    }
  }

  // 没单独配视觉模型 → 看看文案模型本身能不能看图
  const text = await resolveTextModel();
  if (!text || !text.supportsVision) return null;

  cached = { baseUrl: text.baseUrl, apiKey: text.apiKey, model: text.model };
  return cached;
}

/** 是否配置了可用的视觉模型 */
export async function visionEnabled(): Promise<boolean> {
  return Boolean(await config());
}

/**
 * 描述一张本地图片。
 * @param url 图片地址（本地 /api/files/... 或远程直链）
 */
export async function describeImage(url: string, timeoutMs = 60000): Promise<string> {
  const cfg = await config();
  if (!cfg) return '';

  let imageUrl: string;
  if (url.startsWith('/api/files/')) {
    const key = url.slice('/api/files/'.length);
    let buf: Buffer;
    try {
      buf = await storage.read(key);
    } catch {
      return '';
    }
    const mime = key.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    imageUrl = `data:${mime};base64,${buf.toString('base64')}`;
  } else {
    imageUrl = url;
  }

  const sys =
    '你是服装电商的看图助手。用一句话客观描述这张图里的穿搭：服装颜色与款式、材质感、拍摄场景、光线、人物姿势。不要评价、不要推荐、不要编造看不见的信息。';

  const json = await requestJson<VisionResponse>(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: 'system', content: sys },
        {
          role: 'user',
          content: [
            { type: 'text', text: '描述这张图片。' },
            { type: 'image_url', image_url: { url: imageUrl } },
          ],
        },
      ],
      temperature: 0.3,
      max_tokens: 300,
    }),
    timeoutMs,
  });

  return (json.choices?.[0]?.message?.content ?? '').trim();
}

/**
 * 描述一批成片。任一张失败不影响其它，失败就少一句描述。
 */
export async function describeImages(urls: string[]): Promise<string[]> {
  if (!urls.length) return [];
  if (!(await visionEnabled())) return [];
  const out: string[] = [];
  for (const url of urls.slice(0, 6)) {
    try {
      const desc = await describeImage(url);
      if (desc) out.push(desc);
    } catch {
      // 单张失败跳过
    }
  }
  return out;
}
