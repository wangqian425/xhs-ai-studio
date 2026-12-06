import { prisma } from '@/lib/db';

/**
 * 模板参考图的绑定。
 *
 * 模板的参考图分两类：
 *   bg    背景图（最多 1 张）—— 生成时只取它的背景
 *   pose  姿势参考图（多张）—— 生成时只取它的姿势
 *
 * 两类都存在 Asset 表里，靠 refRole 区分，通过 templateId 关联到模板。
 */

/** 兼容旧参数：只传 refAssetIds 时，这些图按「背景图」处理 */
export type RefBinding = {
  bgAssetIds: string[];
  poseAssetIds: string[];
};

/**
 * 从请求体里解析出背景图 / 姿势图两组 id。
 *
 * 兼容两种入参：
 *   新：{ bgAssetIds: [...], poseAssetIds: [...] }
 *   旧：{ refAssetIds: [...] }  → 全部按背景图处理
 */
export function parseRefBinding(body: Record<string, unknown>): RefBinding | null {
  const hasNew =
    Array.isArray(body.bgAssetIds) || Array.isArray(body.poseAssetIds);
  if (hasNew) {
    return {
      bgAssetIds: Array.isArray(body.bgAssetIds) ? body.bgAssetIds.map(String) : [],
      poseAssetIds: Array.isArray(body.poseAssetIds) ? body.poseAssetIds.map(String) : [],
    };
  }
  if (Array.isArray(body.refAssetIds)) {
    return {
      bgAssetIds: body.refAssetIds.map(String),
      poseAssetIds: [],
    };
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
  const poseIds = binding.poseAssetIds;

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
  if (poseIds.length) {
    await prisma.asset.updateMany({
      where: { id: { in: poseIds } },
      data: { templateId, role: 'ref', refRole: 'pose' },
    });
  }
}
