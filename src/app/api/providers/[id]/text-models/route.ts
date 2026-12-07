import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { decryptSecret } from '@/lib/crypto';
import { listChatModels } from '@/lib/textModel';
import { requireAdmin } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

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
 * 列出该账号下可用于写文案的对话模型。
 *
 * 不带 id 时用默认供应商的 Key，带 id 时用指定供应商的 Key。
 * 只读操作，不会产生费用。
 */
export async function GET(_req: Request, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const { id } = await ctx.params;

  const row = await prisma.provider.findUnique({
    where: { id },
    select: { baseUrl: true, apiKeyEnc: true },
  });
  if (!row) return fail('供应商不存在或已被删除', 404);

  const apiKey = decryptSecret(row.apiKeyEnc);
  if (!apiKey) return fail('该供应商还没有配置 API Key，无法查询模型列表', 400);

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

    return ok({ models: usable }, `已获取 ${usable.length} 个可用于写文案的模型`);
  } catch (err) {
    return fail(
      err instanceof Error ? err.message : '获取模型列表失败，请检查 BaseURL 与 Key',
      500,
    );
  }
}
