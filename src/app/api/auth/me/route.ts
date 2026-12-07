import { ok, fail } from '@/lib/api';
import { currentUser } from '@/lib/auth';

export const runtime = 'nodejs';

/** 当前登录用户信息 */
export async function GET() {
  const user = await currentUser();
  if (!user) return fail('请先登录', 401);
  return ok(user, '已获取当前用户');
}
