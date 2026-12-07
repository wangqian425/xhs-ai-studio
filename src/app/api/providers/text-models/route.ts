import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { decryptSecret } from '@/lib/crypto';
import { listChatModels } from '@/lib/textModel';
import { requireAdmin } from '@/lib/auth';

type ModelMeta = {
  id?: string;
  name?: string;
  api_supported?: Record<string, boolean>;
  features?: { structured_outputs?: { json_object?: boolean } };
  modalities?: { input_modalities?: string[] };
};

/** 明显是生图/视频/嵌入类的模型，不能用来写文案 */
const NON_CHAT = [
  /seedream/,
  /seedance/,
  /seed3d/,
  /embedding/,
  /audio/,
  /tts/,
  /speech/,
  /image/,
  /character/,
];

/**
 * 列出默认供应商账号下可用于写文案的对话模型。
 * 用于「添加供应商」时还没指定供应商的场景。
 */
export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const rows = await prisma.provider.findMany({
    where: { enabled: true },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    select: { baseUrl: true, apiKeyEnc: true },
  });

  for (const row of rows) {
    const apiKey = decryptSecret(row.apiKeyEnc);
    if (!apiKey) continue;
    try {
      const models = await listChatModels(row.baseUrl, apiKey, true);
      const usable = models
        .filter((m) => {
          const mid = m.id ?? m.name ?? '';
          if (!mid) return false;
          if (m.api_supported && m.api_supported['chat/completions'] === false) return false;
          return !NON_CHAT.some((p) => p.test(mid));
        })
        .map((m) => ({
          id: m.id ?? m.name ?? '',
          supportsJson: m.features?.structured_outputs?.json_object === true,
          supportsVision: (m.modalities?.input_modalities ?? []).includes('image'),
        }))
        .filter((m) => m.id);

      if (usable.length) {
        return ok({ models: usable }, `已获取 ${usable.length} 个可用于写文案的模型`);
      }
    } catch {
      // 换下一个供应商继续试
    }
  }

  return ok({ models: [] }, '暂无可查询的账号，请先给供应商配置 API Key');
}
