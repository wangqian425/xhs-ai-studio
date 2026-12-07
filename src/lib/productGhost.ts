import type { ImageProvider, RefInput } from './providers/types';

/**
 * 白底产品图（ghost product）。
 *
 * 为什么要这一步：
 *
 * 用户上传的产品图往往是「模特穿着/拿着商品」的生活照。这张图里藏着
 * 一只**已经握着东西的手**。当它和背景图（也带一个人）一起喂给生图模型时，
 * 两个参考图对「手应该怎么摆」的要求互相冲突，模型只能靠"再复制一个人"
 * 来弥合 —— 结果就是成片里出现第三只手。
 *
 * 解法：先让生图模型把产品图重绘成一张**纯白底、没有人物没有手**的商品图，
 * 模型收到的就只剩一个干净的"幽灵商品"，不需要从产品图里借人形，
 * 也就没有第三只手了。
 *
 * 实测：用 Seedream 把「模特手持棕色灯芯绒外套」转成白底产品图后，
 * 领型/纽扣/口袋全部保留，模特与手臂完全消失；再与背景图合成，
 * 成片里的外套与白底图完全一致。
 *
 * 注意：这是「重绘」不是「抠图」—— 颜色和版式几乎一致，但走线、口袋盖
 * 这类微小细节可能漂移。要像素级保真只能走抠图路线，但那样产品图会带上
 * 原背景和光影，反而不适合套到新的场景里。
 */

/**
 * 转白底的提示词。
 *
 * 用「商品/服装」而不是具体品类名 —— 产品可能是包、鞋、饰品，
 * 写死品类会让模型把包画成衣服。
 */
export const GHOST_PROMPT = [
  '生成图1中那件商品（那套服装）的电商产品展示图：纯白色背景的无缝背景纸，',
  '商品自然摊放或悬挂展示，无任何人物、无手、无身体、无模特、无衣架、无衣架杆。',
  '完整保留这件商品的款式、颜色、面料、纽扣、领型、口袋、走线细节，不得改动。',
  '柔和均匀的影棚产品光，真实质感，商业电商产品图。',
].join('');

/** 白底产品图的负面词：同样要把人和手压掉 */
export const GHOST_NEGATIVE = [
  'person',
  'model',
  'human',
  'face',
  'body',
  'hand',
  'arm',
  'mannequin',
  'hanger',
  'mannequin body',
  'worn clothing on a person',
].join(', ');

/**
 * 把一张产品图转成白底产品图。
 *
 * 复用生图供应商自己的 generate —— 不新增 provider 协议，
 * Seedream / Gemini / OpenAI 兼容的供应商都能走同一条路。
 *
 * 失败时抛错，由调用方决定回退策略（回退用原产品图，
 * 不要因为一张图转换失败就拖垮整批生成）。
 */
export async function generateGhostProduct(
  provider: ImageProvider,
  productRef: RefInput,
): Promise<RefInput> {
  const result = await provider.generate({
    prompt: GHOST_PROMPT,
    negativePrompt: GHOST_NEGATIVE,
    refs: [productRef],
    aspectRatio: '3:4',
    count: 1,
  });

  const img = result.images?.[0];
  if (!img?.buf?.length) {
    throw new Error('白底产品图生成失败：模型没有返回图片');
  }

  return {
    role: 'product',
    url: productRef.url,
    buf: img.buf,
    mime: img.mime || 'image/png',
  };
}
