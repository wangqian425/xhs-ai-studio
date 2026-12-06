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

const KIND_DESC: Record<RefKind, string> = {
  bg: '只取其背景',
  pose: '只取其姿势',
  product: '产品必须与它完全一致',
};

/** 把 Asset.refRole / RefInput.role 归一成三种职责之一 */
export function refKindOf(role: string): RefKind {
  if (role === 'product') return 'product';
  if (role === 'pose') return 'pose';
  return 'bg';
}

/**
 * 产品保真约束（内置固定）。
 *
 * 分成若干固定片段，按本次实际带了哪些参考图挑选：
 * - 产品保真那几条永远在（这是本功能的核心保证）
 * - 背景 / 姿势那几条只在确实带了对应参考图时才出现，
 *   避免模型去参考一张并不存在的图
 */
function buildConstraint(kinds: Set<RefKind>): string {
  const lines: string[] = ['【硬性约束 · 产品保真与参考图职责】'];

  lines.push(
    '1. 画面中的产品必须且只能来自「产品参考图」。产品的款式、颜色、材质、图案、版型、Logo、配件必须与产品参考图完全一致；不得替换、不得重新设计、不得臆造细节、不得改配色、不得增删单品。',
  );
  lines.push('2. 不得出现产品参考图中不存在的其他产品、饰品、花纹或文字。');
  if (kinds.has('bg')) {
    lines.push(
      '3. 背景只来自「背景参考图」：沿用其场景、空间层次、光线、色调与反射质感，不得替换场景、不得改变时间与天气。',
    );
  }
  if (kinds.has('pose')) {
    lines.push(
      '4. 人物姿势只来自「姿势参考图」：沿用其肢体姿态、构图与取景视角；姿势参考图中的人物身份、脸、发型、背景与原有衣物一律不得出现在成片中。',
    );
  }
  if (kinds.has('product')) {
    lines.push(
      '5. 产品参考图中若有模特或人手，只保留产品本身，不得保留人物、手部或原背景。',
    );
  }

  return lines.join('\n');
}

/**
 * 生成参考图清单。
 *
 * 编号从 1 开始，顺序与 refs 数组一致 —— 也就是模型实际收到的顺序。
 */
export function describeRefs(refs: PromptRef[]): string {
  if (!refs.length) return '';
  const lines = ['【参考图清单】'];
  refs.forEach((ref, i) => {
    const kind = refKindOf(ref.role);
    lines.push(`第 ${i + 1} 张：${KIND_LABEL[kind]}（${KIND_DESC[kind]}）`);
  });
  return lines.join('\n');
}

/**
 * 组装最终送入生图模型的提示词。
 *
 * 结构（顺序固定，模型读起来层次清晰）：
 *   1. 硬性约束段（内置固定）
 *   2. 参考图清单（编号 = 实际传入顺序）
 *   3. 模板提示词
 *   4. 本次补充提示词
 *   5. 本张变体说明（哪张姿势图等）
 *   6. 硬性约束段重申（放最后，防止中段内容把约束冲淡）
 */
export function buildImagePrompt(opts: {
  refs: PromptRef[];
  templatePrompt?: string;
  extraPrompt?: string;
  variantNote?: string;
}): string {
  const { refs, templatePrompt, extraPrompt, variantNote } = opts;
  const kinds = new Set<RefKind>(refs.map((r) => refKindOf(r.role)));
  const constraint = buildConstraint(kinds);

  const parts: string[] = [constraint];

  const refList = describeRefs(refs);
  if (refList) parts.push(refList);

  const tpl = (templatePrompt ?? '').trim();
  if (tpl) parts.push(tpl);

  const extra = (extraPrompt ?? '').trim();
  if (extra) parts.push(extra);

  const variant = (variantNote ?? '').trim();
  if (variant) parts.push(variant);

  // 末尾重申：长提示词里，靠后的约束更容易被模型记住
  parts.push(constraint);

  return parts.join('\n\n');
}
