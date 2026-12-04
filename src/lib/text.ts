import { requestJson } from '@/lib/http';
import { resolveTextModel, type TextModelConfig } from '@/lib/textModel';

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<Record<string, unknown>>;
};

type ChatResponse = {
  choices?: { message?: { content?: string } }[];
};

let cached: TextModelConfig | null = null;

/**
 * 文案模型配置。
 *
 * 具体规则见 src/lib/textModel.ts：优先用运营在供应商上显式指定的文案模型，
 * 其次用环境变量里配好的独立文案模型，最后自动从生图供应商的账号里
 * 找一个能写文案的对话模型（复用同一把 Key，不用再申请一份）。
 */
async function config(): Promise<TextModelConfig | null> {
  if (cached) return cached;
  cached = await resolveTextModel();
  return cached;
}

/** 文案模型是否可用（没配 Key 时为 false） */
export async function textModelReady(): Promise<boolean> {
  return Boolean(await config());
}

/**
 * 调用文案模型。
 *
 * 首选模型不可用（比如该账号没开通这个模型）时，自动降级到备选模型，
 * 避免因为一个模型名过期就让整条笔记掉进兜底模板。
 */
export async function chat(
  messages: ChatMessage[],
  opts: { temperature?: number; json?: boolean; model?: string; timeoutMs?: number } = {},
): Promise<string> {
  const cfg = await config();
  if (!cfg) throw new Error('未配置文案模型 Key（TEXT_API_KEY，或在「生图供应商」里填一个可用 Key）');

  const candidates = opts.model ? [opts.model] : [cfg.model, ...cfg.fallbacks];
  let lastError: unknown;

  for (const model of candidates) {
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature: opts.temperature ?? 0.8,
    };
    if (opts.json) body.response_format = { type: 'json_object' };

    try {
      const json = await requestJson<ChatResponse>(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: opts.timeoutMs ?? 120000,
      });

      const content = json.choices?.[0]?.message?.content ?? '';
      if (!content) throw new Error('文案模型返回为空');
      return content.trim();
    } catch (err) {
      // 只有「模型不存在/未开通」才值得换模型重试；
      // 超时、限流这类错误重试也救不回来，直接抛出。
      lastError = err;
      if (!isModelUnavailableError(err)) throw err;
    }
  }

  throw lastError;
}

/** 判断错误是不是「模型名不对/该账号没开通这个模型」 */
function isModelUnavailableError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /InvalidEndpointOrModel|not exist|not activated|未开通|不存在|ModelNotFound/i.test(message);
}

export type NoteOutput = { title: string; body: string; tags: string[] };

export type NoteInput = {
  /** 模板 + 补充提示词合并后的完整提示词 */
  prompt: string;
  /** 模板名 */
  templateName?: string;
  /** 本次额外填写的提示词（用户临时补充的内容） */
  extraPrompt?: string;
  /** 本次生成的图片数量 */
  imageCount: number;
  /** 视觉模型对成片的描述（可选） */
  imageDescriptions?: string[];
  /** 随机选题角度 */
  angles?: string[];
  /** 随机开头风格 */
  opening?: string;
  /** 随机种子 */
  seed?: string;
  /** 同模板最近写过的标题，要求避开 */
  avoidTitles?: string[];
  /** 本次用到的产品图文件名（款号） */
  productNames?: string[];
};

/**
 * 依据这次的出图信息生成小红书笔记。
 *
 * 同一个模板每次生成出来的文案必须不一样，所以除了提示词之外，
 * 还会喂进去：随机选题角度、随机开头风格、同模板的历史标题（要求避开）、
 * 以及视觉模型对成片的客观描述。
 */
export async function generateNote(input: NoteInput): Promise<NoteOutput> {
  const productNames = input.productNames ?? [];
  const imageDescriptions = input.imageDescriptions ?? [];

  const sys = [
    '你是小红书服饰类账号的内容策划。输出必须是 JSON：{"title":"...","body":"...","tags":["..."]}。',
    'title 不超过 20 字，不含链接与价格；body 为 4~5 段中文口语文案，段间空行；tags 为 8-12 个词，不带 #。',
    '不得出现绝对化用语与违禁词，不得承诺显瘦显高等绝对效果。',
    '必须严格围绕指定的「写作角度」和「开头方式」来写，不要写成通用模板文案。',
  ].join(' ');

  const user: string[] = [];

  user.push(`这次出图的内容方向（来自用户提示词）：\n${input.prompt.slice(0, 1200)}`);

  if (input.templateName) {
    user.push(`使用的模板：${input.templateName}`);
  }
  if (input.extraPrompt?.trim()) {
    user.push(`用户本次额外补充的要求（要体现在文案里）：\n${input.extraPrompt.trim().slice(0, 600)}`);
  }
  if (productNames.length) {
    user.push(`这次涉及的款式（文件名/款号）：${productNames.join('、')}`);
  }
  if (imageDescriptions.length) {
    user.push(
      `这几张成片的客观内容描述（照着它写，不要编造画面里没有的东西）：\n${imageDescriptions
        .map((d, i) => `图${i + 1}：${d}`)
        .join('\n')}`,
    );
  }
  if (input.angles?.length) {
    user.push(`本次写作角度（必须围绕它展开）：${input.angles.join('；')}`);
  }
  if (input.opening) {
    user.push(`开头方式：${input.opening}`);
  }
  if (input.avoidTitles?.length) {
    user.push(
      `下面是同一模板最近已经写过的标题，本次标题与正文必须与之明显不同（不要重复同样的切入点、不要出现相同句式）：\n${input.avoidTitles
        .slice(0, 10)
        .join('\n')}`,
    );
  }

  user.push(`一共 ${input.imageCount} 张图，请围绕同一套穿搭写一篇笔记。`);
  user.push(`本次随机种子：${input.seed ?? ''}（用于让每次输出都不一样）`);

  const raw = await chat(
    [{ role: 'system', content: sys }, { role: 'user', content: user.join('\n\n') }],
    { json: true, temperature: 1 },
  );
  const parsed = safeJson(raw);
  return {
    title: String(parsed.title ?? '').slice(0, 20),
    body: String(parsed.body ?? '').slice(0, 800),
    tags: Array.isArray(parsed.tags)
      ? parsed.tags.map((t) => String(t).replace(/^#/, '')).slice(0, 12)
      : [],
  };
}

/** 按指令改写文案 */
export async function rewriteCopy(input: { text: string; action: string; extra?: string }): Promise<string> {
  const sys = '你是小红书文案编辑。只输出改写后的正文，不要解释，不要加引号。保持原文长度量级与段落结构。';
  const user = [`改写指令：${input.action}`, input.extra ? `补充要求：${input.extra}` : '', `原文：\n${input.text}`]
    .filter(Boolean)
    .join('\n');
  return chat([{ role: 'system', content: sys }, { role: 'user', content: user }], { temperature: 0.9 });
}

export async function suggestTitles(input: { body: string; limit: number }): Promise<string[]> {
  const sys = '你是小红书标题编辑。输出 3 条候选标题，每行一条，不要编号，不要解释。';
  const user = `每个标题不超过 ${input.limit} 字。\n正文摘要：\n${input.body.slice(0, 600)}`;
  const raw = await chat([{ role: 'system', content: sys }, { role: 'user', content: user }], { temperature: 0.9 });
  return raw
    .split('\n')
    .map((l) => l.replace(/^\d+[.、)]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 3);
}

export function safeJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw.replace(/```json|```/g, '').trim()) as Record<string, unknown>;
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return {};
  }
}

/**
 * 没有配置文案模型时的初稿。
 *
 * 也要每次都不一样：随机挑一个角度、随机换句式，
 * 再把提示词里的关键词嵌进去，避免同一个模板永远同一段话。
 */
export function fallbackNote(
  prompt: string,
  opts: { angles?: string[]; seed?: string; productNames?: string[] } = {},
): NoteOutput {
  const keyword = (prompt.match(/[一-龥]{2,6}(?:风|感|系|风)/)?.[0] ?? '这套').trim();
  const angle = opts.angles?.[0] ?? '日常出门穿';
  const angle2 = opts.angles?.[1] ?? '怎么穿都好看';
  const sku = opts.productNames?.[0];

  const openings = [
    `最近这套${keyword}真的穿到停不下来。`,
    `说真的，${keyword}look 完全没有门槛。`,
    `谁能想到一套${keyword}可以这么百搭。`,
    `${keyword}这件事，我算是研究明白了。`,
  ];
  const middles = [
    `之前也试过很多搭配，不是显矮就是太正式，这套的比例刚好。`,
    `重点是穿上不用动脑，早上出门省下十分钟。`,
    `版型不挑人，微胖妹妹也能穿，这点在当下很难得。`,
    `单看每件都普通，搭起来却意外地好看。`,
  ];
  const closings = [
    `你们更爱通勤穿还是周末穿？评论区告诉我～`,
    `还想看哪种风格？留言我下次安排。`,
    `有没有同款的朋友，评论区集合。`,
    `这个搭配你们打几分呀？`,
  ];

  const pickOne = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

  return {
    title: `${keyword}穿搭｜${angle}`.slice(0, 20),
    body: [
      pickOne(openings),
      '',
      pickOne(middles),
      '',
      `这次想写的是${angle}，也想聊聊${angle2}。`,
      sku ? `这次的款号是 ${sku}，拿不准的可以对照一下。` : '',
      '',
      '体感尺码：正常码，版型偏宽松，参考身高体重再对照尺码表，供参考以实物为准。',
      '',
      pickOne(closings),
    ]
      .filter((line) => line !== '')
      .join('\n'),
    tags: pickMany(['今日穿搭', '韩系穿搭', '通勤穿搭', '女装分享', 'OOTD', '穿搭日记', '平价穿搭', '显高穿搭', '秋冬穿搭', '日常穿搭'], 8),
  };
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
