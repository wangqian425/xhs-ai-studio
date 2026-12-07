import { prisma } from '@/lib/db';

/**
 * 模板参考图的绑定。
 *
 * 模板只有一类参考图：
 *   bg  背景图（最多 1 张）—— 生成时它就是画面主体：
 *       人物、姿态、场景、光线全来自它，只把服装换成产品图里的商品。
 */

/** 兼容旧参数：只传 refAssetIds 时，这些图按「背景图」处理 */
export type RefBinding = {
  bgAssetIds: string[];
};

/**
 * 从请求体里解析出背景图 id。
 *
 * 兼容两种入参：
 *   新：{ bgAssetIds: [...] }
 *   旧：{ refAssetIds: [...] }  → 全部按背景图处理
 */
export function parseRefBinding(body: Record<string, unknown>): RefBinding | null {
  if (Array.isArray(body.bgAssetIds)) {
    return { bgAssetIds: body.bgAssetIds.map(String) };
  }
  if (Array.isArray(body.refAssetIds)) {
    return { bgAssetIds: body.refAssetIds.map(String) };
  }
  return null;
}

/**
 * 整体替换模板绑定的参考图。
 *
 * 先把该模板当前绑定的图全部解绑，再按 refRole 重新绑定，
 * 保证「没在入参里的旧图」不会残留在模板上。
 */
export async function bindTemplateRefs(
  templateId: string,
  binding: RefBinding,
): Promise<void> {
  // 背景图最多 1 张
  const bgIds = binding.bgAssetIds.slice(0, 1);

  // 先解绑这个模板上现有的全部参考图
  await prisma.asset.updateMany({
    where: { templateId },
    data: { templateId: null },
  });

  if (bgIds.length) {
    await prisma.asset.updateMany({
      where: { id: { in: bgIds } },
      data: { templateId, role: 'ref', refRole: 'bg' },
    });
  }
}
