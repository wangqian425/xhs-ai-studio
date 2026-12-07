import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { apiKeyOf, type ProviderRow } from '@/lib/providers/registry';
import { requestJson, buildErrorText } from '@/lib/http';
import { requireAdmin } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

/**
 * 能力探测：只做只读的连通性检查，不产生图片费用。
 * 探测失败不算「请求失败」，所以统一用 ok() 返回，由前端决定用 warning 提示。
 */
export async function POST(_req: Request, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const { id } = await ctx.params;
  const row = (await prisma.provider.findUnique({
    where: { id },
  })) as unknown as ProviderRow | null;
  if (!row) return fail('供应商不存在或已被删除', 404);

  const key = apiKeyOf(row);
  const base = row.baseUrl.replace(/\/+$/, "");
  if (!key) {
    return ok(
      { ok: false, error: '未配置 API Key', fix: '在供应商卡片上填写 Key' },
      '',
    );
  }

  try {
    if (row.protocol === "gemini") {
      await requestJson<unknown>(`${base}/models`, {
        headers: { "x-goog-api-key": key },
        timeoutMs: 20000,
      });
    } else if (row.protocol === "volc") {
      await requestJson<unknown>(`${base}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        timeoutMs: 20000,
      });
    } else {
      await requestJson<unknown>(`${base}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        timeoutMs: 20000,
      });
    }
    return ok({ ok: true, message: '连通正常' }, '连通正常');
  } catch (err) {
    const { message, detail } = buildErrorText(err);
    return ok(
      {
        ok: false,
        error: message,
        detail,
        fix: '检查 BaseURL 是否包含正确的路径前缀、模型名是否存在于该账号',
      },
      '',
    );
  }
}
