import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { collectAssetFiles, removeUnreferencedFiles } from '@/lib/assetFiles';
import { requireUser } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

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
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const current = await prisma.job.findUnique({
    where: { id },
    include: { assets: true },
  });
  if (!current) return fail('记录不存在或已被删除', 404);

  // 成片文件在本地存储里，但同一张图可能被别的记录共用，
  // 所以先删数据库记录（级联删掉素材行），再按引用计数清理文件。
  const files = collectAssetFiles(current.assets);
  await prisma.job.delete({ where: { id } });
  await removeUnreferencedFiles(files);

  return ok({ id }, `记录「${current.name || '未命名生成'}」已删除`);
}
