import { prisma } from "@/lib/db";
import { ok, fail } from "@/lib/api";
import { apiKeyOf, type ProviderRow } from "@/lib/providers/registry";
import { requestJson } from "@/lib/http";
import { requireAdmin } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

type ModelList = {
  data?: { id?: string; name?: string }[];
  models?: { id?: string; name?: string }[];
};

/** 列出该供应商账号下可用的模型，供配置模型名时参考 */
export async function GET(_req: Request, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) return fail("没有权限访问该资源", 403);

  const { id } = await ctx.params;
  const row = (await prisma.provider.findUnique({
    where: { id },
  })) as unknown as ProviderRow | null;
  if (!row) return fail("供应商不存在或已被删除", 404);

  const key = apiKeyOf(row);
  const base = row.baseUrl.replace(/\/+$/, "");
  if (!key) return fail("该供应商还没有配置 API Key，无法查询模型列表", 400);

  try {
    const headers: Record<string, string> =
      row.protocol === "gemini"
        ? { "x-goog-api-key": key }
        : { Authorization: `Bearer ${key}` };
    const body = await requestJson<ModelList>(`${base}/models`, {
      headers,
      timeoutMs: 20000,
    });
    const names = (body.data ?? body.models ?? [])
      .map((m) => m.id ?? m.name ?? "")
      .filter(Boolean);
    return ok({ models: names }, `已获取 ${names.length} 个可用模型`);
  } catch (err) {
    return fail(
      err instanceof Error ? err.message : "获取模型列表失败，请检查 BaseURL 与 Key",
      500,
    );
  }
}
