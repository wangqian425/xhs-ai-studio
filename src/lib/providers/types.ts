export type RefRole = 'product' | 'look' | 'bg_ref' | 'style_ref' | 'model_ref';

export interface RefInput {
  role: string;
  url: string;
  buf: Buffer;
  mime: string;
}

export interface ImageGenRequest {
  prompt: string;
  negativePrompt?: string;
  refs: RefInput[];
  aspectRatio: string;
  seed?: string;
  count: number;
  strength?: number;
}

export interface GeneratedImage {
  buf: Buffer;
  mime: string;
}

export interface ImageGenResult {
  images: GeneratedImage[];
  raw: unknown;
  cost: number;
}

export interface ProviderCapabilities {
  multiImage: boolean;
  maxImages: number;
  aspectRatios: string[];
  supportsMask: boolean;
  supportsEdit: boolean;
  supportsStrength: boolean;
  supportsSeed: boolean;
}

/**
 * 参考图的保留优先级。
 *
 * 供应商能吃的参考图数量有限，超出的要丢掉 —— 但丢哪张很关键：
 * 产品图决定了成片里穿什么，丢了成片就废了；
 * 背景图决定了人物、姿态、场景，丢了整个画面就没了。
 */
const REF_PRIORITY: Record<string, number> = {
  product: 0,
  bg: 1,
};

function refPriority(role: string): number {
  if (role === 'product') return REF_PRIORITY.product;
  return REF_PRIORITY.bg;
}

/**
 * 按供应商能力裁剪参考图。
 *
 * 裁剪后参考图的顺序会变化（保留优先级高的排在前面），
 * 因此调用方必须在裁剪之后才生成「参考图清单」，
 * 否则清单里的编号会和模型实际收到的图错位。
 */
export function limitRefs(
  refs: RefInput[],
  capabilities: Pick<ProviderCapabilities, 'multiImage' | 'maxImages'>,
): RefInput[] {
  const max = capabilities.multiImage ? Math.max(1, capabilities.maxImages) : 1;
  if (refs.length <= max) return refs;

  // 稳定排序：优先级高的靠前，同优先级保持原顺序
  const indexed = refs.map((ref, i) => ({ ref, i }));
  indexed.sort((a, b) => {
    const d = refPriority(a.ref.role) - refPriority(b.ref.role);
    return d !== 0 ? d : a.i - b.i;
  });

  const kept = indexed.slice(0, max).sort((a, b) => a.i - b.i);
  return kept.map((x) => x.ref);
}

export interface ImageProvider {
  id: string;
  name: string;
  protocol: string;
  model: string;
  capabilities: ProviderCapabilities;
  generate(req: ImageGenRequest): Promise<ImageGenResult>;
  /** 基于已生成结果再编辑（局部重绘 / 以图生图） */
  edit?(req: ImageGenRequest & { source: RefInput }): Promise<ImageGenResult>;
}

export const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  multiImage: false,
  maxImages: 1,
  aspectRatios: ['1:1', '3:4', '4:3', '16:9'],
  supportsMask: false,
  supportsEdit: false,
  supportsStrength: false,
  supportsSeed: false,
};

/**
 * 画幅 → 具体像素尺寸。
 *
 * 注意各家支持的尺寸集合不同：
 *   · OpenAI 只认 1024x1024 / 1536x1024 / 1024x1536 三个值，
 *     所以 4:3 与 16:9 只能映射到 1536x1024（比例略有偏差）。
 *   · 9:16 与 3:4 都映射到 1024x1536（OpenAI 没有更长的竖图）。
 */
export function aspectToSize(aspect: string): string {
  switch (aspect) {
    case '1:1':
      return '1024x1024';
    case '4:3':
      return '1536x1024';
    case '16:9':
      return '1536x1024';
    case '9:16':
      return '1024x1536';
    case '3:4':
    default:
      return '1024x1536';
  }
}
