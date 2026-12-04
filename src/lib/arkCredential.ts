import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';

/**
 * 找一个「能直接调 OpenAI 兼容 /chat/completions」的凭证。
 *
 * 背景：很多人只在一个地方配了 Key —— 比如在「生图供应商」页面里填了
 * 火山方舟的 Key，选的模型是 doubao-seedream-4-0。
 * 但文案模型与视觉模型要走同一个 Key 的另一个端点（/chat/completions），
 * 不需要再申请一份。
 *
 * 优先级：
 *   1. 环境变量里显式配的（TEXT_API_* / VISION_API_* / BUILTIN_VOLC_*）
 *   2. 数据库里某个启用的供应商行（用它加密保存的 Key 与 BaseURL）
 */

export type ArkCredential = {
  baseUrl: string;
  apiKey: string;
  /** 凭证来自哪个供应商（仅用于日志排查） */
  source: string;
};

/** 从数据库里找一个能用的供应商凭证 */
async function credentialFromProviders(): Promise<ArkCredential | null> {
  try {
    const providers = await prisma.provider.findMany({
      where: { enabled: true },
      orderBy: { isDefault: 'desc' },
      take: 20,
    });

    for (const p of providers) {
      if (p.protocol === 'mock') continue;
      const apiKey = decryptSecret(p.apiKeyEnc ?? '');
      if (!apiKey) continue;
      const baseUrl = (p.baseUrl ?? '').trim();
      if (!baseUrl) continue;
      // 只有 OpenAI 兼容的协议才能直接复用
      if (!['volc', 'custom', 'openai-image'].includes(p.protocol)) continue;
      return { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, source: `provider:${p.name}` };
    }
  } catch {
    // 数据库不可用时按「没有凭证」处理
  }
  return null;
}

/**
 * 取文案/视觉模型用的凭证。
 * @param opts.envBase 显式指定的 BaseURL（环境变量）
 * @param opts.envKey  显式指定的 Key（环境变量）
 */
export async function resolveCredential(opts: {
  envBase?: string;
  envKey?: string;
}): Promise<ArkCredential | null> {
  const envBase = opts.envBase?.trim();
  const envKey = opts.envKey?.trim();

  if (envBase && envKey) {
    return { baseUrl: envBase.replace(/\/+$/, ''), apiKey: envKey, source: 'env' };
  }

  // 只有一边配了也不能用（base 缺了或 key 缺了），继续往下找
  const fromDb = await credentialFromProviders();
  if (fromDb) return fromDb;

  return null;
}
