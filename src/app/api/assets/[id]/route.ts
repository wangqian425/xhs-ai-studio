import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { removeStoredFile } from '@/lib/storage';

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const asset = await prisma.asset.findUnique({ where: { id } });
  if (!asset) return fail('素材不存在或已被删除', 404);

  // 素材记录删掉后，磁盘上的原图和缩略图也要一并清理
  await removeStoredFile(asset.url);
  await removeStoredFile(asset.thumbUrl);
  await prisma.asset.delete({ where: { id } });
  return ok({ id }, '图片已删除');
}
