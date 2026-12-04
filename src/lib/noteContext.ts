import { prisma } from '@/lib/db';

/**
 * 文案「每次都不一样」的上下文生成。
 *
 * 同一个模板生成的 prompt 完全一样，如果直接把 prompt 丢给文案模型，
 * 出来的文案会高度雷同。这里额外引入三类变量：
 *   1. 随机选题角度 —— 决定这篇笔记从哪个切面写
 *   2. 随机开头风格 —— 决定第一句怎么搭
 *   3. 历史标题去重 —— 把同模板最近写过的标题喂给模型，要求避开
 */

/** 选题角度池：每次抽 2 个，决定这篇笔记写什么 */
const ANGLES = [
  '通勤穿搭：早八到下班一套撑住',
  '约会穿搭：温柔但不甜腻',
  '周末出游：出片又不用动脑搭配',
  '材质细节：面料手感与版型挑人程度',
  '配色思路：同色系叠穿的安全感',
  '尺码与身材：不同体型怎么选',
  '拍照姿势：对镜自拍怎么站才显腿长',
  '场景氛围：室内暖光与街头冷光的差别',
  '单品清单：这次一共穿了几件、分别是什么',
  '价格与性价比：贵的那件值不值',
  '换季搭配：早晚温差怎么加减',
  '约会与上班两用：一衣多穿',
  '身材扬长避短：哪里该收、哪里该放',
  '洗护与打理：这件衣服好不好打理',
  '搭配公式：三件套通用公式',
  '踩雷提醒：这次不这么穿的原因',
];

/** 开头风格池：决定第一句的结构 */
const OPENINGS = [
  '用一句提问开头，引发共鸣',
  '用一个具体场景开头（时间、地点、天气）',
  '用一个反差开头（以为…结果…）',
  '用一个数字开头（三套搭配/一个公式）',
  '用一句短陈述开头，直接给结论',
  '用一句吐槽开头（踩过的坑）',
];

/** 随机取一个元素 */
function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

/** 随机取 n 个不重复元素 */
function pickMany<T>(list: T[], n: number): T[] {
  const pool = [...list];
  const out: T[] = [];
  while (out.length < n && pool.length) {
    out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return out;
}

/** 随机种子：给模型一点额外扰动，也让同一次任务的多次调用可区分 */
export function randomSeed(): string {
  return Math.random().toString(36).slice(2, 10);
}

export type NoteContext = {
  /** 随机选题角度 */
  angles: string[];
  /** 随机开头风格 */
  opening: string;
  /** 随机种子 */
  seed: string;
  /** 同模板最近写过的标题，要求避开 */
  avoidTitles: string[];
  /** 本次用到的产品图文件名（通常是款号） */
  productNames: string[];
};

/**
 * 组装文案上下文。
 *
 * @param templateId 模板 id：用来找「同模板最近写过什么」
 * @param productNames 本次使用的产品图文件名
 */
export async function buildNoteContext(
  templateId?: string | null,
  productNames: string[] = [],
): Promise<NoteContext> {
  let avoidTitles: string[] = [];

  if (templateId) {
    try {
      const recent = await prisma.job.findMany({
        where: { templateId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { note: { select: { title: true } } },
      });
      avoidTitles = recent
        .map((j) => j.note?.title ?? '')
        .filter((t) => t.trim().length > 0);
    } catch {
      // 历史标题拿不到不影响主流程
    }
  }

  return {
    angles: pickMany(ANGLES, 2),
    opening: pick(OPENINGS),
    seed: randomSeed(),
    avoidTitles,
    productNames: productNames.filter(Boolean).slice(0, 12),
  };
}
