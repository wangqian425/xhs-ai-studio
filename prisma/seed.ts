import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/password";

const prisma = new PrismaClient();

/**
 * 系统模板：只有「名称 + 一段 prompt」，运营可直接改。
 *
 * 文案必须匹配当前的参考图方案：
 *   第 1 张 背景参考图 —— 人物、姿态、场景、光线全来自它
 *   第 2 张 产品参考图 —— 白底产品图，把里面的商品穿到背景图的人身上
 *
 * 所以模板里不再描述「该怎么摆 pose」「该穿什么」，
 * 只描述「保留什么」和「换成什么」。
 */
const TEMPLATES = [
  {
    id: "tpl-korean-mirror",
    name: "韩系女装 · 对镜自拍",
    prompt: [
      "对镜自拍风格的真实手机照片，竖版 3:4。",
      "",
      "画面：保留背景参考图中人物的身份、姿态、动作、身体朝向、手持物与取景视角，人物怎么站、脸怎么挡、手机举在哪，都照原样，不要改动；保留原图的场景、光线与色调。",
      "",
      "穿搭：把背景参考图中模特身上的服装整体替换为产品参考图里的商品——款式、颜色、材质、图案、版型、Logo 与所有配饰必须与产品参考图完全一致，不得替换、不得重新设计、不得臆造细节、不得改配色；背景参考图人物原有的服装不得保留。",
      "",
      "风格：韩系休闲、简约高级感，自然光（室内窗光或傍晚街拍），真实手机摄影质感，轻微颗粒，不要影棚打光，不要过度磨皮。",
      "",
      "构图：沿用背景参考图的构图与视角，人物全身与完整穿搭入镜。",
    ].join("\n"),
    negative:
      "full visible face, uncovered face, visible face, multiple faces, extra fingers, deformed hands, extra arms, extra limbs, third hand, two garments worn at once, original outfit unchanged, distorted body proportions, warped clothing, wrong garment color, changed outfit, mannequin, doll, illustration, anime, 3d render, cgi, painting, blurry, low resolution, oversaturated, plastic skin, heavy retouch, watermark, logo, text, caption, collage, split screen, picture frame, mirror frame, nsfw",
  },
  {
    id: "tpl-urban-commute",
    name: "轻奢都市 · 落地窗通勤",
    prompt: [
      "真实手机拍摄的照片，竖版 3:4。",
      "",
      "画面：保留背景参考图中人物的身份、姿态、动作、取景视角与背景空间结构，不要改动动作与场景；保留原图的光线与色调。",
      "",
      "穿搭：把背景参考图中模特身上的服装整体替换为产品参考图里的商品——款式、颜色、材质、图案、版型、Logo 与所有配饰（帽子、墨镜、包袋等）必须与产品参考图完全一致，不得替换、不得臆造；背景参考图人物原有的服装不得保留。",
      "",
      "风格：轻奢都市感，中性色调，午后自然光从侧后方进入，真实手机摄影质感，不要影棚打光，不要过度磨皮。",
      "",
      "构图：沿用背景参考图的构图，人物占画面约 2/3，保留环境信息。",
    ].join("\n"),
    negative:
      "studio strobe, heavy retouch, plastic skin, cartoon, illustration, 3d render, watermark, text, logo, collage, split screen, blurry, low resolution, deformed hands, extra fingers, extra limbs, third hand, two garments worn at once, original outfit unchanged, distorted body proportions, warped clothing, wrong garment color, mannequin, nsfw",
  },
  {
    id: "tpl-campus",
    name: "学院风 · 校园日常",
    prompt: [
      "真实手机拍摄的生活照，竖版 3:4。",
      "",
      "画面：保留背景参考图中人物的身份、姿态、动作、取景视角与校园氛围，不要改动动作与场景；保留原图的光线与色调。",
      "",
      "穿搭：把背景参考图中模特身上的服装整体替换为产品参考图里的商品——款式、颜色、材质、图案、版型与所有配饰必须与产品参考图完全一致，不得替换、不得臆造；背景参考图人物原有的服装不得保留。",
      "",
      "风格：学院风、青春感，日间自然光，明亮清爽，真实手机摄影质感，轻微颗粒，不要影棚打光。",
      "",
      "构图：沿用背景参考图的构图，保留校园氛围元素但不要抢主体。",
    ].join("\n"),
    negative:
      "studio lighting, heavy retouch, plastic skin, cartoon, illustration, 3d render, watermark, text, logo, collage, split screen, blurry, low resolution, deformed hands, extra fingers, extra limbs, third hand, two garments worn at once, original outfit unchanged, distorted body proportions, warped clothing, wrong garment color, mannequin, nsfw",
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
      // Seedream 支持 seed 参数：同 seed + 同提示词可复现，
      // 不同 seed 让「同一姿势的不同变体」不重样。
      supportsSeed: true,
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

  // 管理员种子账号。
  // 已存在时只补角色，不覆盖密码 —— 否则每次 seed 都会把线上改过的密码冲回去。
  const adminUsername = (process.env.ADMIN_USERNAME || "admin").trim();
  const existingAdmin = await prisma.user.findUnique({
    where: { username: adminUsername },
  });
  if (!existingAdmin) {
    const adminPassword = process.env.ADMIN_PASSWORD || "admin123456";
    await prisma.user.create({
      data: {
        username: adminUsername,
        passwordHash: hashPassword(adminPassword),
        displayName: "管理员",
        role: "admin",
        enabled: true,
      },
    });
    console.log(
      `seeded admin user: ${adminUsername} (默认密码 ${adminPassword}，请登录后立即修改)`,
    );
  } else if (existingAdmin.role !== "admin") {
    await prisma.user.update({
      where: { id: existingAdmin.id },
      data: { role: "admin" },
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
