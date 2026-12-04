import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/** 系统模板：只有「名称 + 一段 prompt」，运营可直接改 */
const TEMPLATES = [
  {
    id: "tpl-korean-mirror",
    name: "韩系女装 · 对镜自拍",
    prompt: [
      "对镜自拍风格的真实手机照片，竖版 3:4。",
      "",
      "画面：一位身形自然的女性模特手持手机对镜自拍，手机背面朝向观众并完整遮挡住面部，人物的脸完全不可见、不出现完整人脸；视角即手机取景器视角，可见手机背面与摄像头模组。",
      "",
      "穿搭：严格按上传的参考图还原整套穿搭——上衣、外套、下装、鞋子，以及帽子、墨镜、包袋等配饰都要出镜，款式、颜色、材质不得替换或臆造。",
      "",
      "背景：沿用参考图里的真实生活场景、光线与色调。",
      "",
      "风格：韩系休闲、简约高级感，自然光（室内窗光或傍晚街拍），真实手机摄影质感，轻微颗粒，不要影棚打光，不要过度磨皮。",
      "",
      "构图：手机超广角轻微畸变，人物居中，全身穿搭完整入镜，姿态自然放松。",
    ].join("\n"),
    negative:
      "full visible face, uncovered face, visible face, multiple faces, extra fingers, deformed hands, extra arms, distorted body proportions, warped clothing, wrong garment color, changed outfit, mannequin, doll, illustration, anime, 3d render, cgi, painting, blurry, low resolution, oversaturated, plastic skin, heavy retouch, watermark, logo, text, caption, collage, split screen, picture frame, mirror frame, nsfw",
  },
  {
    id: "tpl-urban-commute",
    name: "轻奢都市 · 落地窗通勤",
    prompt: [
      "真实手机拍摄的照片，竖版 3:4。",
      "",
      "画面：都市女性在落地窗前的室内空间自拍，构图自然，像随手记录的生活片段。",
      "",
      "穿搭：严格按上传的参考图还原整套穿搭与所有配饰（帽子、墨镜、包袋等），款式、颜色、材质不得替换或臆造。",
      "",
      "风格：轻奢都市感，中性色调，午后自然光从侧后方进入，真实手机摄影质感，不要影棚打光，不要过度磨皮。",
      "",
      "构图：人物占画面 2/3，保留环境信息，浅景深但保留背景细节。",
    ].join("\n"),
    negative:
      "studio strobe, heavy retouch, plastic skin, cartoon, illustration, 3d render, watermark, text, logo, collage, split screen, blurry, low resolution, deformed hands, extra fingers, distorted body proportions, warped clothing, wrong garment color, mannequin, nsfw",
  },
  {
    id: "tpl-campus",
    name: "学院风 · 校园日常",
    prompt: [
      "真实手机拍摄的生活照，竖版 3:4。",
      "",
      "画面：年轻女生在校园或街边的日常状态，自然抓拍感，不要摆拍。",
      "",
      "穿搭：严格按上传的参考图还原整套穿搭与所有配饰，款式、颜色、材质不得替换或臆造。",
      "",
      "风格：学院风、青春感，日间自然光，明亮清爽，真实手机摄影质感，轻微颗粒，不要影棚打光。",
      "",
      "构图：人物居中偏左，背景保留校园氛围元素但不要抢主体。",
    ].join("\n"),
    negative:
      "studio lighting, heavy retouch, plastic skin, cartoon, illustration, 3d render, watermark, text, logo, collage, split screen, blurry, low resolution, deformed hands, extra fingers, distorted body proportions, warped clothing, wrong garment color, mannequin, nsfw",
  },
];

const PROVIDERS = [
  {
    id: "prov-mock",
    name: "演示 · 本地占位图（无需 Key）",
    protocol: "mock",
    model: "mock",
    baseUrl: "local://mock",
    capabilities: {
      multiImage: true,
      maxImages: 6,
      aspectRatios: ["3:4", "1:1"],
      supportsEdit: true,
    },
  },
  {
    id: "prov-volc-seedream",
    name: "内置 · 即梦 Seedream 5.0-pro",
    protocol: "volc",
    model: "doubao-seedream-5-0-pro-260628",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    capabilities: {
      multiImage: true,
      maxImages: 10,
      aspectRatios: ["3:4", "1:1", "4:3", "9:16"],
      supportsEdit: true,
    },
  },
  {
    id: "prov-gemini-image",
    name: "内置 · Gemini 图像",
    protocol: "gemini",
    model: "gemini-2.5-flash-image",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    capabilities: {
      multiImage: true,
      maxImages: 6,
      aspectRatios: ["3:4", "1:1", "4:3", "9:16"],
      supportsEdit: true,
    },
  },
  {
    id: "prov-openai-compatible",
    name: "内置 · OpenAI 兼容中转（需填 Key）",
    protocol: "openai-image",
    model: "gpt-image-1",
    baseUrl: "https://api.openai.com/v1",
    capabilities: {
      multiImage: true,
      maxImages: 4,
      aspectRatios: ["3:4", "1:1", "4:3"],
      supportsEdit: true,
    },
  },
];

async function main() {
  for (const t of TEMPLATES) {
    await prisma.template.upsert({
      where: { id: t.id },
      update: { name: t.name, prompt: t.prompt, negativePrompt: t.negative },
      create: {
        id: t.id,
        name: t.name,
        prompt: t.prompt,
        negativePrompt: t.negative,
        isSystem: true,
      },
    });
  }

  for (const p of PROVIDERS) {
    await prisma.provider.upsert({
      where: { id: p.id },
      update: {
        capabilities: p.capabilities,
        model: p.model,
        baseUrl: p.baseUrl,
      },
      create: { ...p, kind: "builtin", apiKeyEnc: "", enabled: true },
    });
  }

  console.log("seeded:", {
    templates: TEMPLATES.length,
    providers: PROVIDERS.length,
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
