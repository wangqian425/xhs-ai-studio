import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { encryptSecret, maskSecret } from '@/lib/crypto';
import { apiKeyOf, type ProviderRow } from '@/lib/providers/registry';

export async function GET() {
  const rows = await prisma.provider.findMany({
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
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
      requestTemplate: r.requestTemplate,
      responseJsonPath: r.responseJsonPath,
      hasKey: Boolean(apiKeyOf(r as unknown as ProviderRow)),
      keyMasked: maskSecret(apiKeyOf(r as unknown as ProviderRow)),
    })),
    `已加载 ${rows.length} 个供应商`,
  );
}

export async function POST(req: Request) {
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
