/**
 * 生图提示词组装。
 *
 * 这里集中处理三件模型「看不见、只能靠文字告诉它」的事：
 *
 *   1. 参考图职责 —— 各家协议把图片传给模型时只有顺序，没有角色标注
 *      （openai 一律叫 ref.png、gemini 按 parts 顺序、volc 按数组顺序），
 *      所以必须用文字声明「第几张是背景 / 姿势 / 产品」。
 *   2. 参考图清单 —— 编号必须与模型实际收到的顺序严格一致，
 *      因此清单必须在「裁剪之后」生成。
 *   3. 产品保真约束 —— 保证成片里的产品来自用户上传的产品图，
 *      而不是模型自己编的。这段是内置固定的，模板不可编辑、不可关闭。
 *
 * ⚠️ 参考图的传入顺序很关键：
 *    Seedream / Gemini 这类模型会把数组第 1 张当作「画面主体」来锚定，
 *    所以姿势参考图必须排在最前面（见 src/worker/index.ts）。
 *    如果背景图排在第一位，而背景图里恰好有一个人，
 *    模型会把那个人连同姿势整张搬过来 —— 姿势参考图就完全失效了。
 */

/** 参考图在本次生成中的职责 */
export type RefKind = 'bg' | 'pose' | 'product';

/** 参与提示词组装的参考图（只需角色与 url） */
export type PromptRef = {
  role: string;
  url?: string;
};

const KIND_LABEL: Record<RefKind, string> = {
  bg: '背景参考图',
  pose: '姿势参考图',
  product: '产品参考图',
};

/** 把 Asset.refRole / RefInput.role 归一成三种职责之一 */
export function refKindOf(role: string): RefKind {
  if (role === 'product') return 'product';
  if (role === 'pose') return 'pose';
  return 'bg';
}

/**
 * 每张参考图的职责说明。
 *
 * 写成短祈使句而不是长定语从句 —— Seedream 对短指令的遵循度更高。
 * n 是这张图在模型实际收到的数组里的序号（从 1 开始）。
 */
function dutyLine(kind: RefKind, n: number): string {
  switch (kind) {
    case 'pose':
      return (
        `画面主体。人物动作、身体朝向、手持物、镜头高度与取景视角必须与第 ${n} 张完全一致；` +
        `其中的人物身份、脸、发型、原衣物与原背景不得出现在成片中。`
      );
    case 'bg':
      return (
        `只取场景、空间层次、光线与色调；图中的人物、手部、动作与脸部一律不得出现在成片中。`
      );
    case 'product':
      return (
        `产品必须与第 ${n} 张完全一致：款式、颜色、材质、图案、版型、Logo、配件不得替换、不得臆造、不得增删单品；` +
        `图中若有模特或人手，只保留产品本身。`
      );
  }
}

/**
 * 生成参考图清单。
 *
 * 编号从 1 开始，顺序与 refs 数组一致 —— 也就是模型实际收到的顺序。
 * 清单同时承担「角色声明」的职责：协议层没有 role 字段，
 * 模型只能靠这段文字知道每张图该管什么。
 */
export function describeRefs(refs: PromptRef[]): string {
  if (!refs.length) return '';
  const lines = ['【参考图清单】'];
  refs.forEach((ref, i) => {
    const kind = refKindOf(ref.role);
    lines.push(`第 ${i + 1} 张：${KIND_LABEL[kind]} —— ${dutyLine(kind, i + 1)}`);
  });
  return lines.join('\n');
}

/**
 * 内置的固定负面词。
 *
 * 模板负面词管画质、畸变、水印这些通用问题；
 * 这一段专门堵「姿势 / 人物被参考图带偏」这个方向 ——
 * 背景图里有个完整人像时，模型很容易把人一起搬过来。
 *
 * 这段对所有模板生效，模板改不掉。
 */
export const FIXED_NEGATIVE = [
  'background person in output',
  'face from background reference',
  'pose copied from background reference',
  'pose from background reference',
  'person from pose reference appearing',
  'duplicated person',
  'extra person in frame',
  'identity of reference model',
  'clothing from background reference',
  'clothing from pose reference',
].join(', ');

/**
 * 组装最终送入生图模型的提示词。
 *
 * 结构（顺序固定，模型读起来层次清晰）：
 *   1. 参考图清单（含职责声明 + 「参考图」消歧）
 *   2. 模板提示词
 *   3. 本次补充提示词
 *   4. 本张变体说明（哪张姿势图等）
 *   5. 核心约束重申（放最后，防止中段内容把约束冲淡）
 *
 * 注意：整段总字数要克制。
 * Seedream 官方建议中文提示词不超过 300 字，超了模型会忽略细节、
 * 只抓重点 —— 之前把约束段首尾各重复一遍、超过 800 个中文字，
 * 结果模板里真正描述画面的内容反而被稀释掉了。
 */
export function buildImagePrompt(opts: {
  refs: PromptRef[];
  templatePrompt?: string;
  extraPrompt?: string;
  variantNote?: string;
}): string {
  const { refs, templatePrompt, extraPrompt, variantNote } = opts;
  const parts: string[] = [];

  const refList = describeRefs(refs);
  if (refList) {
    parts.push(refList);
    // 「参考图」消歧：系统里有三类参考图，模板文案里裸露的「参考图」
    // 默认会被模型理解成第 1 张，这里提前钉死语义。
    parts.push(
      '本提示词中的「参考图」「上传的图」默认指产品参考图；背景只来自背景参考图，姿势只来自姿势参考图。',
    );
  }

  const tpl = (templatePrompt ?? '').trim();
  if (tpl) parts.push(tpl);

  const extra = (extraPrompt ?? '').trim();
  if (extra) parts.push(extra);

  const variant = (variantNote ?? '').trim();
  if (variant) parts.push(variant);

  // 末尾重申：长提示词里，靠后的约束更容易被模型记住。
  // 只重申最关键的三件事，不整段复制。
  const kinds = new Set<RefKind>(refs.map((r) => refKindOf(r.role)));
  const tail: string[] = ['【重申】'];
  if (kinds.has('pose')) tail.push('姿势以姿势参考图为准。');
  if (kinds.has('bg')) tail.push('背景取自背景参考图，其中的人物不得出现。');
  if (kinds.has('product')) tail.push('产品必须来自产品参考图。');
  if (tail.length > 1) parts.push(tail.join(''));

  return parts.join('\n\n');
}
