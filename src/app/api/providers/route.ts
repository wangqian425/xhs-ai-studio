import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { encryptSecret, maskSecret } from '@/lib/crypto';
import { apiKeyOf, capabilitiesOf, type ProviderRow } from '@/lib/providers/registry';
import { currentUser, requireAdmin } from '@/lib/auth';

export const runtime = 'nodejs';

/**
 * 供应商列表。
 *
 * 管理员看到全部字段（含地址、协议、Key 掩码等管理信息）；
 * 普通账号只拿到工作台下拉框需要的最小字段 —— 不泄漏供应商配置。
 */
export async function GET() {
  const user = await currentUser();
  if (!user) return fail('请先登录', 401);

  const rows = await prisma.provider.findMany({
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });

  if (!user.isAdmin) {
    return ok(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        enabled: r.enabled,
        isDefault: r.isDefault,
        hasKey: Boolean(apiKeyOf(r as unknown as ProviderRow)),
        // 画幅是工作台下单必需的（决定成片比例），不属于敏感配置，可以给
        aspectRatios: capabilitiesOf(r as unknown as ProviderRow).aspectRatios,
      })),
      `已加载 ${rows.length} 个供应商`,
    );
  }

  return ok(
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      protocol: r.protocol,
      baseUrl: r.baseUrl,
      model: r.model,
      textModel: r.textModel,
      enabled: r.enabled,
      isDefault: r.isDefault,
      capabilities: r.capabilities,
      // 顶层也给一份画幅列表 —— 工作台按供应商过滤画幅选项时要读这个字段
      aspectRatios: capabilitiesOf(r as unknown as ProviderRow).aspectRatios,
      requestTemplate: r.requestTemplate,
      responseJsonPath: r.responseJsonPath,
      hasKey: Boolean(apiKeyOf(r as unknown as ProviderRow)),
      keyMasked: maskSecret(apiKeyOf(r as unknown as ProviderRow)),
    })),
    `已加载 ${rows.length} 个供应商`,
  );
}

/** 新建供应商（仅管理员） */
export async function POST(req: Request) {
  const admin = await requireAdmin();
  if (!admin) return fail('没有权限访问该资源', 403);

  const body = await req.json().catch(() => ({}));
  if (!body?.name || !body?.protocol) {
    return fail('请填写供应商名称并选择协议', 400);
  }
  const created = await prisma.provider.create({
    data: {
      name: String(body.name),
      kind: body.kind === 'builtin' ? 'builtin' : 'custom',
      protocol: String(body.protocol),
      baseUrl: String(body.baseUrl ?? ''),
      apiKeyEnc: body.apiKey ? encryptSecret(String(body.apiKey)) : '',
      model: String(body.model ?? ''),
      textModel: String(body.textModel ?? ''),
      capabilities: body.capabilities ?? {},
      requestTemplate: body.requestTemplate ?? {},
      responseJsonPath: String(body.responseJsonPath ?? 'data.0.url'),
      enabled: true,
    },
  });
  return ok({ id: created.id }, `供应商「${created.name}」已创建`);
}
