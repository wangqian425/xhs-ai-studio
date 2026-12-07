/**
 * 生图提示词组装。
 *
 * 这里集中处理三件模型「看不见、只能靠文字告诉它」的事：
 *
 *   1. 参考图职责 —— 各家协议把图片传给模型时只有顺序，没有角色标注
 *      （openai 一律叫 ref.png、gemini 按 parts 顺序、volc 按数组顺序），
 *      所以必须用文字声明「第几张是背景 / 产品」。
 *   2. 参考图清单 —— 编号必须与模型实际收到的顺序严格一致，
 *      因此清单必须在「裁剪之后」生成。
 *   3. 产品保真约束 —— 保证成片里的产品来自用户上传的产品图，
 *      而不是模型自己编的。这段是内置固定的，模板不可编辑、不可关闭。
 *
 * 本方案只有两张参考图：
 *   第 1 张 背景参考图 —— 画面主体（人、姿态、场景、光线都在这里）
 *   第 2 张 产品参考图 —— 白底产品图，只需要把它里面的商品穿到第 1 张的人身上
 *
 * ⚠️ 参考图的传入顺序很关键：
 *    Seedream / Gemini 这类模型会把数组第 1 张当作「画面主体」来锚定，
 *    所以背景图必须排在最前面（见 src/worker/index.ts）。
 *    白底产品图是干净的商品图，排在后面只贡献「穿什么」，
 *    不会和背景图里的人物争夺身体 —— 这是消除「第三只手」的关键。
 *
 * ── 姿态模式 ──────────────────────────────────────────────
 *   两套文案并存，互不影响：
 *     · 固定姿态（poseMode = fixed，默认）—— 姿态、动作、取景视角全部照原样。
 *       这是保真度最高的基线，**文案一个字都不能改**。
 *     · 姿势池轮换（poseMode = pose）—— 放开身体姿态，但身份与行为语义锁死。
 *       姿势词表见 src/lib/posePool.ts。
 */

/** 参考图在本次生成中的职责 */
export type RefKind = 'bg' | 'product';

/** 参与提示词组装的参考图（只需角色与 url） */
export type PromptRef = {
  role: string;
  url?: string;
};

const KIND_LABEL: Record<RefKind, string> = {
  bg: '背景参考图',
  product: '产品参考图',
};

/** 把 Asset.refRole / RefInput.role 归一成两种职责之一 */
export function refKindOf(role: string): RefKind {
  if (role === 'product') return 'product';
  return 'bg';
}

/**
 * 每张参考图的职责说明。
 *
 * 写成短祈使句而不是长定语从句 —— Seedream 对短指令的遵循度更高。
 *
 * bgNum / productNum 是这两类图在模型实际收到的数组里的序号（从 1 开始），
 * 交叉引用时必须用对方的真实编号 —— 写错编号模型就会去改背景图自己。
 *
 * poseFlexible = true 时（姿势池模式），身体姿态改由「本张姿态」段负责，
 * 这里必须**删掉**姿态 / 动作 / 取景视角相关的约束，否则与姿势指令互相打架。
 */
function dutyLine(
  kind: RefKind,
  n: number,
  other: { bgNum: number; productNum: number },
  poseFlexible = false,
): string {
  switch (kind) {
    case 'bg':
      if (poseFlexible) {
        return (
          `画面主体。保留图中人物的身份、脸、五官、发型、肤色、体型，` +
          `以及场景、光线与色调；只把人物身上的服装替换成第 ${other.productNum} 张里的商品，` +
          `背景图人物原有的服装不得保留。身体姿态按「本张姿态」执行，其余不变。` +
          `若图中没有人，就在同一场景中按描述生成一位模特。`
        );
      }
      return (
        `画面主体。保留图中人物的身份、姿态、动作、身体朝向、手持物、取景视角，` +
        `以及场景、光线、色调；只把人物身上的服装替换成第 ${other.productNum} 张里的商品，` +
        `其余一切不变。若图中没有人，就在同一场景中按描述生成一位模特。`
      );
    case 'product':
      return (
        `干净的白底产品图，只需把其中的商品穿到第 ${other.bgNum} 张的人物身上。` +
        `商品的款式、颜色、材质、图案、版型、Logo、配件必须与第 ${n} 张完全一致，` +
        `不得替换、不得重新设计、不得臆造细节、不得改配色、不得增删单品。`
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
export function describeRefs(refs: PromptRef[], poseFlexible = false): string {
  if (!refs.length) return '';
  // 先算出两类图各自的序号，职责文案里要交叉引用对方的编号
  const numOf = (kind: RefKind) => refs.findIndex((r) => refKindOf(r.role) === kind) + 1;
  const bgNum = numOf('bg');
  const productNum = numOf('product');

  const lines = ['【参考图清单】'];
  refs.forEach((ref, i) => {
    const kind = refKindOf(ref.role);
    lines.push(
      `第 ${i + 1} 张：${KIND_LABEL[kind]} —— ${dutyLine(kind, i + 1, { bgNum, productNum }, poseFlexible)}`,
    );
  });
  return lines.join('\n');
}

/**
 * 内置的固定负面词。
 *
 * 模板负面词管画质、畸变、水印这些通用问题；
 * 这一段专门堵「身体被拼错」这个方向 ——
 * 背景图里的人和产品图里的商品是两个来源，模型很容易把它们拼成
 * 一个人两只手加上一只多余的第三方的手。
 *
 * 这段对所有模板生效，模板改不掉。
 */
export const FIXED_NEGATIVE = [
  'third hand',
  'extra hand',
  'extra arm',
  'extra limbs',
  'three hands',
  'duplicated person',
  'two people merged',
  'merged body',
  'two garments worn at once',
  'original outfit of background person unchanged',
  'two different outfits on one person',
  'disconnected hand',
  'floating accessory',
].join(', ');

/**
 * 本张变体说明。
 *
 * 告诉模型「这张用的是第几张参考图」，让同一批多张图之间有明确的区分，
 * 避免模型把上一张的残留带进来。
 *
 * 编号必须来自「裁剪之后」的 refs —— 供应商不支持那么多图时，
 * 实际收到的数组顺序和编号都会变，照着原始顺序写就会指错图。
 *
 * poseFlexible = true（姿势池模式）时不再重复背景图的姿态职责 ——
 * 职责清单里已经写过了，重复一遍既浪费字数又和姿势指令冲突。
 */
export function buildVariantNote(opts: {
  refs: PromptRef[];
  productSlot: { sourceName?: string } | null;
  productTotal: number;
  index: number;
  total: number;
  /** 姿势池模式：身体姿态改由「本张姿态」段声明，背景图姿态职责不再重复 */
  poseFlexible?: boolean;
}): string {
  const parts: string[] = [`本张为第 ${opts.index + 1}/${opts.total} 张。`];

  // 找到各类参考图在模型实际收到的数组里的序号（从 1 开始）
  const numOf = (role: string): number =>
    opts.refs.findIndex((r) => r.role === role) + 1;
  const bgNum = numOf('bg');
  const productNum = numOf('product');

  if (bgNum > 0 && !opts.poseFlexible) {
    parts.push(
      `第 ${bgNum} 张（背景参考图）里的人物就是画面主体，只把他的服装换成产品参考图里的商品，` +
        `姿态、动作、取景视角、场景与光线保持不变。`,
    );
  }

  if (opts.productSlot && productNum > 0) {
    const name = opts.productSlot.sourceName?.trim();
    parts.push(
      `第 ${productNum} 张是产品参考图${name ? ` ${name}` : ""}的白底产品图，` +
        `把其中的商品整体穿到第 ${bgNum > 0 ? bgNum : 1} 张的人物身上，` +
        `商品细节不得替换或臆造，背景图人物原有的服装不得保留。`,
    );
  }

  return parts.join('');
}

/**
 * 组装最终送入生图模型的提示词。
 *
 * 结构（顺序固定，模型读起来层次清晰）：
 *   1. 参考图清单（含职责声明 + 「参考图」消歧）
 *   2. 模板提示词
 *   3. 本次补充提示词
 *   4. 本张变体说明（用了哪张产品图）
 *   5. 本张姿态（仅姿势池模式）
 *   6. 核心约束重申（放最后，防止中段内容把约束冲淡）
 *
 * 注意：整段总字数要克制。
 * Seedream 官方建议中文提示词不超过 300 字，超了模型会忽略细节、
 * 只抓重点 —— 之前把约束段首尾各重复一遍、超过 800 个中文字，
 * 结果模板里真正描述画面的内容反而被稀释掉了。
 *
 * poseInstruction 非空即视为「姿势池模式」。
 */
export function buildImagePrompt(opts: {
  refs: PromptRef[];
  templatePrompt?: string;
  extraPrompt?: string;
  variantNote?: string;
  /** 姿势池模式：身体姿态指令（空 = 固定姿态，基线文案） */
  poseInstruction?: string;
  /** 姿势池模式：该档位需要补的保真补偿约束 */
  poseFidelity?: string;
}): string {
  const {
    refs,
    templatePrompt,
    extraPrompt,
    variantNote,
    poseInstruction,
    poseFidelity,
  } = opts;
  const poseFlexible = Boolean(poseInstruction && poseInstruction.trim());
  const parts: string[] = [];

  const refList = describeRefs(refs, poseFlexible);
  if (refList) {
    parts.push(refList);
    // 「参考图」消歧：系统里有背景图/产品图两类，模板文案里裸露的「参考图」
    // 默认会被模型理解成第 1 张，这里提前钉死语义。
    parts.push('本提示词中的「参考图」「上传的图」默认指产品参考图；人物与场景只来自背景参考图。');
  }

  const tpl = (templatePrompt ?? '').trim();
  if (tpl) parts.push(tpl);

  const extra = (extraPrompt ?? '').trim();
  if (extra) parts.push(extra);

  const variant = (variantNote ?? '').trim();
  if (variant) parts.push(variant);

  // 姿势池模式的姿态段。
  //
  // 关键：模板文案里通常写着「人物怎么站、脸怎么挡、手机举在哪，都照原样不要改动」
  // （见 prisma/seed.ts），那句把身体姿态也锁住了，与放开姿态直接冲突。
  // 这里必须**显式划清边界** —— 说明「照原样」指的是身份与行为方式，
  // 否则模型同时收到两个矛盾指令，结果还是照原样，等于功能没生效。
  if (poseFlexible) {
    const poseLines = ['【本张姿态】'];
    poseLines.push(
      '背景图人物的身份与行为方式（脸怎么挡、手机举在哪、在做什么）照原样；' +
        '身体姿态按以下执行：',
    );
    poseLines.push(poseInstruction!.trim());
    poseLines.push(
      '人物身份、脸、五官、发型、肤色与体型与背景参考图完全一致，不得换成另一个人。',
    );
    const fid = (poseFidelity ?? '').trim();
    if (fid) poseLines.push(fid);
    // 每条独立成行：模型读换行分段比读一整段长句更清楚，
    // 也能避免上一条末尾没标点导致下一条直接粘上去。
    parts.push(poseLines.join('\n'));
  }

  // 末尾重申：长提示词里，靠后的约束更容易被模型记住。
  // 只重申最关键的两件事，不整段复制。
  const kinds = new Set<RefKind>(refs.map((r) => refKindOf(r.role)));
  const tail: string[] = ['【重申】'];
  if (kinds.has('bg')) {
    tail.push(
      poseFlexible ? '人物身份与场景取自背景参考图。' : '人物与场景取自背景参考图。',
    );
  }
  if (kinds.has('product')) tail.push('服装必须整体替换为产品参考图里的商品，不得保留原服装。');
  if (tail.length > 1) parts.push(tail.join(''));

  return parts.join('\n\n');
}
