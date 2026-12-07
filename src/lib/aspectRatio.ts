/**
 * 成片画幅（aspect ratio）。
 *
 * 上传的参考图 / 产品图保留原图比例（见 src/lib/storage.ts），
 * 只有**成片**按用户选择的画幅输出。
 *
 * 画幅集合与供应商的 aspectRatios 能力对齐：
 * 用户只能选供应商声明支持的画幅，否则选了就生成不出来。
 */

/** 全部可选画幅（界面展示用） */
export const ASPECT_RATIOS = [
  '3:4',
  '1:1',
  '4:3',
  '9:16',
  '16:9',
] as const;

export type AspectRatio = (typeof ASPECT_RATIOS)[number];

/** 默认画幅：小红书竖版 */
export const DEFAULT_ASPECT: AspectRatio = '3:4';

/** 画幅的中文说明，界面上提示用户 */
export const ASPECT_LABEL: Record<string, string> = {
  '3:4': '竖版 3:4（小红书推荐）',
  '1:1': '正方形 1:1',
  '4:3': '横版 4:3',
  '9:16': '超长竖版 9:16',
  '16:9': '宽屏 16:9',
};

/**
 * 校验画幅。
 *
 * 只接受白名单里的值 —— 画幅会拼进提示词、也会传给供应商 API，
 * 不能让用户传任意字符串进来。
 */
export function normalizeAspect(input: unknown): AspectRatio {
  const s = String(input ?? '').trim();
  return (ASPECT_RATIOS as readonly string[]).includes(s)
    ? (s as AspectRatio)
    : DEFAULT_ASPECT;
}

/**
 * 按供应商能力过滤画幅。
 *
 * 供应商没声明 aspectRatios 时（老配置），默认放行全部 ——
 * 与 DEFAULT_CAPABILITIES 的行为一致，不因为缺配置就卡住用户。
 */
export function availableAspects(supported?: string[] | null): AspectRatio[] {
  if (!supported?.length) return [...ASPECT_RATIOS];
  const allowed = ASPECT_RATIOS.filter((a) => supported.includes(a));
  // 供应商一个都不支持时退回默认，至少还能出图
  return allowed.length ? allowed : [DEFAULT_ASPECT];
}
