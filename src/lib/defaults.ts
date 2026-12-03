import { prisma } from '@/lib/db';

/**
 * 默认项（默认供应商 / 默认模板）的切换。
 *
 * 约束：同一类里全局最多只有一个默认项。
 * 实现方式是先把同类其它项的 isDefault 置 false，再把目标置 true。
 */

/** 把某个供应商设为默认；传 null 表示取消默认 */
export async function setDefaultProvider(id: string | null): Promise<void> {
  if (id === null) {
    await prisma.provider.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    return;
  }
  const provider = await prisma.provider.findUnique({ where: { id } });
  if (!provider) throw new Error('供应商不存在');
  if (!provider.enabled) throw new Error('该供应商已停用，请先启用再设为默认');
  await prisma.$transaction([
    prisma.provider.updateMany({ where: { isDefault: true }, data: { isDefault: false } }),
    prisma.provider.update({ where: { id }, data: { isDefault: true } }),
  ]);
}

/** 把某个模板设为默认；传 null 表示取消默认 */
export async function setDefaultTemplate(id: string | null): Promise<void> {
  if (id === null) {
    await prisma.template.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    return;
  }
  const template = await prisma.template.findUnique({ where: { id } });
  if (!template) throw new Error('模板不存在');
  await prisma.$transaction([
    prisma.template.updateMany({ where: { isDefault: true }, data: { isDefault: false } }),
    prisma.template.update({ where: { id }, data: { isDefault: true } }),
  ]);
}

/**
 * 供应商被停用时，如果它正好是默认项，就把默认位让给其它可用供应商，
 * 避免工作台默认选到一个不可用的供应商。
 */
export async function ensureUsableDefaultProvider(): Promise<void> {
  const current = await prisma.provider.findFirst({ where: { isDefault: true } });
  if (!current) return;
  if (current.enabled) return;

  await prisma.provider.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
  // 把默认位让给第一个可用供应商；没有可用供应商就保持「无默认」
  const next = await prisma.provider.findFirst({
    where: { enabled: true },
    orderBy: { createdAt: 'asc' },
  });
  if (next) {
    await prisma.provider.update({ where: { id: next.id }, data: { isDefault: true } });
  }
}
