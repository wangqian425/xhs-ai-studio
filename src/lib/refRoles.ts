/**
 * 参考图职责的纯函数工具（客户端 / 服务端都能用）。
 *
 * 不引入 prisma，所以可以被 'use client' 的组件直接引用。
 */

export type RefRole = 'bg' | 'pose';

export type RefAssetLite = {
  id: string;
  url?: string;
  thumbUrl?: string;
  refRole?: string | null;
  role?: string;
  sourceName?: string;
};

/** 取参考图的职责；缺省按背景图处理（存量数据） */
export function refRoleOf(asset: RefAssetLite): RefRole {
  return asset.refRole === 'pose' ? 'pose' : 'bg';
}

/**
 * 拆成背景图 / 姿势参考图两组。
 *
 * 泛型保留原始类型，调用方的 state 不会被降级成 RefAssetLite。
 */
export function splitRefs<T extends RefAssetLite>(assets: T[] | undefined): {
  bg: T[];
  pose: T[];
} {
  const bg: T[] = [];
  const pose: T[] = [];
  for (const a of assets ?? []) {
    if (refRoleOf(a) === 'pose') pose.push(a);
    else bg.push(a);
  }
  return { bg, pose };
}

/**
 * 背景图最多 1 张 —— 生成时只用得上一张背景。
 *
 * 存量模板里可能挂了多张背景图（迁移时全部归为背景），
 * 这里统一只取第一张，保证「界面显示的」「保存的」「实际用的」三者一致。
 */
export function pickBg<T extends RefAssetLite>(assets: T[] | undefined): T[] {
  return splitRefs(assets).bg.slice(0, 1);
}
