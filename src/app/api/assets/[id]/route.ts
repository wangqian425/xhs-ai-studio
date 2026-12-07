import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { collectAssetFiles, removeUnreferencedFiles } from '@/lib/assetFiles';
import { requireUser } from '@/lib/auth';

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { id } = await ctx.params;
  const asset = await prisma.asset.findUnique({ where: { id } });
  if (!asset) return fail('素材不存在或已被删除', 404);

  // 已经属于某个任务的素材不能单独删，否则那条历史记录会缺图
  if (asset.jobId) return fail('这张图已被生成任务使用，不能单独删除', 409);
  if (asset.templateId) return fail('这张图已绑定模板，请先在模板里解绑', 409);

  // 先删数据库记录，再按引用计数清理文件：
  // 同一张图可能被多条记录共用，只有没人引用了才删磁盘文件。
  const files = collectAssetFiles([asset]);
  await prisma.asset.delete({ where: { id } });
  await removeUnreferencedFiles(files);

  return ok({ id }, '图片已删除');
}
