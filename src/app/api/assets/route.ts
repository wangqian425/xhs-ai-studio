import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { requireUser } from '@/lib/auth';

/**
 * 列出「暂存素材」——工作台上传了、但还没绑定到任何任务的产品图。
 *
 * 工作台刷新页面后左栏会空掉，但这些图还在数据库里；
 * 这个接口把它们取回来，用户可以接着用，或者清掉。
 */
export async function GET(req: Request) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const { searchParams } = new URL(req.url);
  const role = searchParams.get('role') ?? 'product';

  const assets = await prisma.asset.findMany({
    where: { jobId: null, templateId: null, role },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  return ok(assets, `已加载 ${assets.length} 张暂存素材`);
}
