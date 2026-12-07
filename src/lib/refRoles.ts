/**
 * 参考图职责的纯函数工具（客户端 / 服务端都能用）。
 *
 * 不引入 prisma，所以可以被 'use client' 的组件直接引用。
 */

/**
 * 模板参考图现在只有一种职责：背景图。
 *
 * （不叫 RefRole —— 那是 DOM 里的全局类型名，同名会冲突。）
 */
export type TemplateRefRole = 'bg';

export type RefAssetLite = {
      id: string;
  url?: string;
  thumbUrl?: string;
  refRole?: string | null;
  role?: string;
  sourceName?: string;
};

/**
 * 取参考图的职责。
 *
 * 历史上支持过 'pose'（姿势参考图），现已废弃 —— 姿势图与背景图同时存在时，
 * 两个来源对「手应该怎么摆」的要求互相冲突，模型会拼出第三只手。
 * 存量数据里可能还有 refRole='pose' 的行，这里一律按背景图处理，
 * 但生成时只会取第一张，所以不会真的用上。
 */
export function refRoleOf(asset: RefAssetLite): TemplateRefRole {
  return 'bg';
}

/**
 * 拆成背景图一组。
 *
 * 泛型保留原始类型，调用方的 state 不会被降级成 RefAssetLite。
 */
export function splitRefs<T extends RefAssetLite>(assets: T[] | undefined): {
  bg: T[];
} {
  const bg: T[] = [...(assets ?? [])];
  return { bg };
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
