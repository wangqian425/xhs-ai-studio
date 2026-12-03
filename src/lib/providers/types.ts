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
