import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { removeStoredFile } from '@/lib/storage';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const job = await prisma.job.findUnique({
    where: { id },
    include: {
      assets: true,
      note: true,
      provider: { select: { id: true, name: true, model: true } },
      template: { select: { id: true, name: true } },
    },
  });
  if (!job) return fail('记录不存在或已被删除', 404);
  return ok(job, '记录已加载');
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const current = await prisma.job.findUnique({
    where: { id },
    include: { assets: true },
  });
  if (!current) return fail('记录不存在或已被删除', 404);

  // 成片文件在本地存储里，数据库记录会级联删除，文件需要手动清理
  for (const asset of current.assets) {
    await removeStoredFile(asset.url);
    await removeStoredFile(asset.thumbUrl);
  }

  await prisma.job.delete({ where: { id } });
  return ok({ id }, `记录「${current.name || '未命名生成'}」已删除`);
}

