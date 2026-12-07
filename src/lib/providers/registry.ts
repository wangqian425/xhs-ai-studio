import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';
import { DEFAULT_CAPABILITIES, limitRefs, type ImageProvider, type ProviderCapabilities } from './types';
import { generateOpenAIImage } from './openai';
import { generateGeminiImage } from './gemini';
import { generateVolcImage } from './volc';
import { generateCustomImage } from './custom';
import { generateMockImage } from './mock';

export type ProviderRow = {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
  apiKeyEnc: string;
  model: string;
  capabilities: unknown;
  requestTemplate?: unknown;
  responseJsonPath?: string | null;
};

/**
 * 读取供应商能力声明，并做类型归一化。
 *
 * capabilities 在库里是 JSON，老数据可能是「字符串」形态
 * （例如 aspectRatios 存成 "" 而不是 []），直接展开会把类型带歪。
 * 这里逐字段归一化，保证拿到的永远是符合 ProviderCapabilities 的形状。
 */
export function capabilitiesOf(row: ProviderRow): ProviderCapabilities {
  const raw = (row.capabilities ?? {}) as Partial<ProviderCapabilities>;
  const merged = { ...DEFAULT_CAPABILITIES, ...raw };
  return {
    ...merged,
    // 画幅只认数组；脏数据（字符串 / null）一律退回默认
    aspectRatios: Array.isArray(merged.aspectRatios)
      ? merged.aspectRatios.filter((a) => typeof a === 'string' && a)
      : DEFAULT_CAPABILITIES.aspectRatios,
  };
}

export function apiKeyOf(row: ProviderRow): string {
  const own = decryptSecret(row.apiKeyEnc ?? '');
  if (own) return own;
  if (row.protocol === 'gemini') return process.env.BUILTIN_GEMINI_API_KEY ?? '';
  if (row.protocol === 'volc') return process.env.BUILTIN_VOLC_API_KEY ?? '';
  return '';
}

export function buildProvider(row: ProviderRow): ImageProvider {
  const capabilities = capabilitiesOf(row);
  const key = apiKeyOf(row);
  const baseUrl = row.baseUrl;

  const gen = async (req: Parameters<ImageProvider['generate']>[0]) => {
    if (!key && row.protocol !== 'mock') {
      throw new Error('该供应商未配置 API Key：请在「生图供应商」页面填写 Key 后重试');
    }
    if (!baseUrl && row.protocol !== 'mock') {
      throw new Error('该供应商未配置 BaseURL');
    }
    const limited = {
      ...req,
      // 按角色优先级裁剪（product > pose > bg），而不是简单截断前 N 张
      refs: limitRefs(req.refs, capabilities),
    };
    switch (row.protocol) {
      case 'mock':
        return generateMockImage(limited);
      case 'gemini':
        return generateGeminiImage(baseUrl, key, row.model, limited);
      case 'volc':
        return generateVolcImage(baseUrl, key, row.model, limited);
      case 'custom':
        return generateCustomImage(
          baseUrl,
          key,
          row.model,
          limited,
          (row.requestTemplate ?? {}) as never,
          row.responseJsonPath ?? 'data.0.url',
        );
      case 'openai-image':
      default:
        return generateOpenAIImage(baseUrl, key, row.model, limited);
    }
  };

  return {
    id: row.id,
    name: row.name,
    protocol: row.protocol,
    model: row.model,
    capabilities,
    generate: gen,
  };
}

export async function getProvider(id: string): Promise<ImageProvider | null> {
  const row = await prisma.provider.findUnique({ where: { id } });
  if (!row || !row.enabled) return null;
  return buildProvider(row as unknown as ProviderRow);
}

export async function getProviderRow(id: string) {
  return prisma.provider.findUnique({ where: { id } });
}
