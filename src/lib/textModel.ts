import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { requestJson } from '@/lib/http';

/**
 * 文案（对话）模型的统一解析。
 *
 * 背景：供应商页面里只配了一把 Key、只填了一个模型名，而那个模型名通常是
 * **生图模型**（如 doubao-seedream-*）。生图模型只支持 /images/generations，
 * 直接拿它写文案必然 404 —— 实测方舟上 seedream 打 /chat/completions 就是
 * InvalidEndpointOrModel.NotFound。
 *
 * 所以这里的思路是：**凭证可以复用生图供应商的 Key，但模型名必须另找。**
 * 方舟这类平台都提供 /models 接口，能列出该账号下真正可用的对话模型，
 * 于是我们自动挑一个能写文案（支持 JSON 输出）的模型出来用。
 *
 * 优先级：
 *   1. 供应商上显式填的「文案模型名」（textModel）—— 运营指定，最高优先
 *   2. TEXT_API_BASE_URL / TEXT_API_KEY / TEXT_MODEL 三个都配了 → 用独立文案模型
 *   3. 都没有 → 自动发现：从生图供应商的 /models 里挑一个对话模型
 *
 * 之所以 2 排在 3 前面：配了独立文案模型就说明运营有意要用它，
 * 不该被自动发现的结果覆盖。
 */

/** 一条模型元信息（方舟 /models 返回的形状） */
type ModelMeta = {
  id?: string;
  name?: string;
  /** 支持的 API 端点，chat/completions=true 才能写文案 */
  api_supported?: Record<string, boolean>;
  /** 结构化输出能力 */
  features?: { structured_outputs?: { json_object?: boolean; json_schema?: boolean } };
  /** 输入输出模态，input 含 image 表示能看图 */
  modalities?: { input_modalities?: string[]; output_modalities?: string[] };
  status?: string;
};

/** 解析出来的文案模型配置 */
export type TextModelConfig = {
  baseUrl: string;
  apiKey: string;
  /** 首选模型 */
  model: string;
  /** 降级候选：首选模型 404 时依次尝试 */
  fallbacks: string[];
  /** 该模型是否支持看图（决定能不能先描述成片再写文案） */
  supportsVision: boolean;
  /** 该模型是否支持 JSON 结构化输出 */
  supportsJson: boolean;
  /** 凭证来源说明，便于排查 */
  source: string;
};

/** 阿里/方舟这类平台的对话模型偏好：优先又快又便宜的 */
const PREFERRED_MODEL_PATTERNS = [
  /^doubao-seed-2-0-mini/,
  /^doubao-seed-2-1-lite/,
  /^doubao-seed-2-0-lite/,
  /^deepseek-v4-1-flash/,
  /^doubao-seed-2-1-pro/,
  /^kimi-k3-1-pro/,
  /^glm-5-4/,
  /^doubao-seed-2-1-turbo/,
];

/** 明显是生图/视频/嵌入的模型，不能用来写文案 */
const NON_CHAT_PATTERNS = [
  /seedream/,
  /seedance/,
  /seed3d/,
  /embedding/,
  /audio/,
  /tts/,
  /speech/,
  /image/,
  /vision-pro$/,
  /character/,
];

/** 缓存 /models 的结果，避免每篇文案都去拉一次 */
let modelsCache: { at: number; key: string; models: ModelMeta[] } | null = null;
const MODELS_CACHE_TTL = 10 * 60 * 1000;

/**
 * 列出该账号下真正可用的对话模型。
 * 只支持 OpenAI 兼容的 /models（方舟、DeepSeek、OpenAI 都有）。
 */
export async function listChatModels(
  baseUrl: string,
  apiKey: string,
  force = false,
): Promise<ModelMeta[]> {
  const base = baseUrl.replace(/\/+$/, '');
  const cacheKey = `${base}|${apiKey.slice(-8)}`;

  if (
    !force &&
    modelsCache &&
    modelsCache.key === cacheKey &&
    Date.now() - modelsCache.at < MODELS_CACHE_TTL
  ) {
    return modelsCache.models;
  }

  const json = await requestJson<{ data?: ModelMeta[]; models?: ModelMeta[] }>(
    `${base}/models`,
    {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeoutMs: 20000,
    },
  );

  const models = json.data ?? json.models ?? [];
  modelsCache = { at: Date.now(), key: cacheKey, models };
  return models;
}

/** 判断一个模型元信息能不能用来写文案 */
function isUsableChatModel(m: ModelMeta): boolean {
  const id = m.id ?? m.name ?? '';
  if (!id) return false;
  // 有些平台明确列了支持的端点，以它为准
  if (m.api_supported && m.api_supported['chat/completions'] === false) return false;
  if (NON_CHAT_PATTERNS.some((p) => p.test(id))) return false;
  return true;
}

/** 模型是否支持 JSON 结构化输出（写文案需要拿到严格的 JSON） */
function supportsJson(m: ModelMeta): boolean {
  return m.features?.structured_outputs?.json_object === true;
}

/** 模型是否能看图 */
function supportsVision(m: ModelMeta): boolean {
  const inputs = m.modalities?.input_modalities ?? [];
  return inputs.includes('image');
}

/**
 * 从候选模型里挑出最适合写文案的一个，并排出降级顺序。
 *
 * 排序思路：能用 JSON 输出是硬需求（拿不到合法 JSON 就没法解析）；
 * 其次偏好便宜快的；再其次才轮到能力更强但更贵的模型。
 */
export function pickChatModel(models: ModelMeta[]): {
  model: string;
  fallbacks: string[];
  supportsVision: boolean;
  supportsJson: boolean;
} | null {
  const usable = models.filter(isUsableChatModel);
  if (usable.length === 0) return null;

  const jsonModels = usable.filter(supportsJson);
  const pool = jsonModels.length > 0 ? jsonModels : usable;

  const score = (m: ModelMeta): number => {
    const id = m.id ?? m.name ?? '';
    const pref = PREFERRED_MODEL_PATTERNS.findIndex((p) => p.test(id));
    // 命中偏好列表的排前面；没命中的排在后面但仍可用
    const base = pref === -1 ? 100 : pref;
    // 能看图的再往前挪一挪，这样一套配置就能同时解决「看图」和「写文案」
    const visionBonus = supportsVision(m) ? -3 : 0;
    return base + visionBonus;
  };

  const sorted = [...pool].sort((a, b) => score(a) - score(b));

  const first = sorted[0];
  const model = first.id ?? first.name ?? '';
  return {
    model,
    fallbacks: sorted
      .slice(1)
      .map((m) => m.id ?? m.name ?? '')
      .filter(Boolean)
      .slice(0, 4),
    supportsVision: supportsVision(first),
    supportsJson: supportsJson(first),
  };
}

/** 供应商行（含解出来的明文 Key） */
type ProviderRow = {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
  model: string;
  /** 运营在界面上显式指定的文案模型名（可空） */
  textModel?: string | null;
  apiKeyEnc: string;
  enabled: boolean;
};

/** 取一个启用中的供应商行（优先有 Key 的） */
async function pickProviderRow(): Promise<ProviderRow | null> {
  const rows = (await prisma.provider.findMany({
    where: { enabled: true },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  })) as unknown as ProviderRow[];

  for (const row of rows) {
    if (decryptSecret(row.apiKeyEnc)) return row;
  }
  return null;
}

/**
 * 解析出当前可用的文案模型。
 * 解析不出时返回 null，调用方会走 fallbackNote 兜底。
 */
export async function resolveTextModel(): Promise<TextModelConfig | null> {
  const provider = await pickProviderRow();

  // 1. 运营在供应商上显式指定了「文案模型名」→ 最高优先
  if (provider?.textModel) {
    const apiKey = decryptSecret(provider.apiKeyEnc);
    if (apiKey) {
      const baseUrl = provider.baseUrl.replace(/\/+$/, '');
      // 仍然去查一次账号可用模型列表：既能给指定模型补上降级链，
      // 也能知道它到底支不支持 JSON 输出 / 看图
      const meta = await describeModel(baseUrl, apiKey, provider.textModel);
      const fallbacks = await listFallbacks(baseUrl, apiKey, provider.textModel);
      return {
        baseUrl,
        apiKey,
        model: provider.textModel,
        fallbacks,
        supportsVision: meta?.vision ?? false,
        // 查不到能力时默认认为支持 JSON：万一不支持，
        // generateNote 里的 safeJson 还能从纯文本里兜底解析
        supportsJson: meta?.json ?? true,
        source: `供应商「${provider.name}」指定的文案模型`,
      };
    }
  }

  // 2. 配了独立的文案模型（三个都要有，否则不算配了）
  const envBase = (process.env.TEXT_API_BASE_URL ?? '').trim();
  const envKey = (process.env.TEXT_API_KEY ?? '').trim();
  const envModel = (process.env.TEXT_MODEL ?? '').trim();
  if (envBase && envKey && envModel) {
    return {
      baseUrl: envBase.replace(/\/+$/, ''),
      apiKey: envKey,
      model: envModel,
      fallbacks: [],
      supportsVision: false,
      supportsJson: true,
      source: '环境变量 TEXT_API_*',
    };
  }

  // 3. 自动发现：复用生图供应商的 Key，但另找一个能写文案的对话模型
  if (!provider) return null;
  const apiKey = decryptSecret(provider.apiKeyEnc);
  if (!apiKey) return null;

  const baseUrl = provider.baseUrl.replace(/\/+$/, '');
  let models: ModelMeta[];
  try {
    models = await listChatModels(baseUrl, apiKey);
  } catch {
    return null;
  }

  const picked = pickChatModel(models);
  if (!picked) return null;

  return {
    baseUrl,
    apiKey,
    model: picked.model,
    fallbacks: picked.fallbacks,
    supportsVision: picked.supportsVision,
    supportsJson: picked.supportsJson,
    source: `自动发现（复用供应商「${provider.name}」的 Key）`,
  };
}

/** 查某个模型的能力（支持 JSON / 支持看图） */
async function describeModel(
  baseUrl: string,
  apiKey: string,
  model: string,
): Promise<{ json: boolean; vision: boolean } | null> {
  try {
    const models = await listChatModels(baseUrl, apiKey);
    const found = models.find((m) => (m.id ?? m.name ?? '') === model);
    if (!found) return null;
    return { json: supportsJson(found), vision: supportsVision(found) };
  } catch {
    return null;
  }
}

/** 指定模型之外的其它可用对话模型，作为降级候选 */
async function listFallbacks(
  baseUrl: string,
  apiKey: string,
  exclude: string,
): Promise<string[]> {
  try {
    const models = await listChatModels(baseUrl, apiKey);
    const picked = pickChatModel(models);
    if (!picked) return [];
    return [picked.model, ...picked.fallbacks].filter((id) => id && id !== exclude).slice(0, 4);
  } catch {
    return [];
  }
}

/**
 * 列出该账号下可用于写文案的模型，供界面下拉选择。
 */
export async function listTextModelChoices(): Promise<
  { id: string; supportsJson: boolean; supportsVision: boolean }[]
> {
  const provider = await pickProviderRow();
  if (!provider) return [];
  const apiKey = decryptSecret(provider.apiKeyEnc);
  if (!apiKey) return [];

  const baseUrl = provider.baseUrl.replace(/\/+$/, '');
  let models: ModelMeta[];
  try {
    models = await listChatModels(baseUrl, apiKey, true);
  } catch {
    return [];
  }

  return models
    .filter(isUsableChatModel)
    .map((m) => ({
      id: m.id ?? m.name ?? '',
      supportsJson: supportsJson(m),
      supportsVision: supportsVision(m),
    }))
    .filter((m) => m.id);
}
