import { requestJson } from '@/lib/http';

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<Record<string, unknown>>;
};

type ChatResponse = {
  choices?: { message?: { content?: string } }[];
};

function base() {
  return (process.env.TEXT_API_BASE_URL ?? 'https://api.deepseek.com/v1').replace(/\/+$/, '');
}

function key() {
  return process.env.TEXT_API_KEY ?? '';
}

function model() {
  return process.env.TEXT_MODEL ?? 'deepseek-chat';
}

export async function chat(
  messages: ChatMessage[],
  opts: { temperature?: number; json?: boolean; model?: string; timeoutMs?: number } = {},
): Promise<string> {
  if (!key()) throw new Error('未配置文案模型 Key（TEXT_API_KEY）');
  const body: Record<string, unknown> = {
    model: opts.model ?? model(),
    messages,
    temperature: opts.temperature ?? 0.8,
  };
  if (opts.json) body.response_format = { type: 'json_object' };

  const json = await requestJson<ChatResponse>(`${base()}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: opts.timeoutMs ?? 120000,
  });

  const content = json.choices?.[0]?.message?.content ?? '';
  if (!content) throw new Error('文案模型返回为空');
  return content.trim();
}

export type NoteOutput = { title: string; body: string; tags: string[] };

/** 依据这次的出图 prompt 生成小红书笔记 */
export async function generateNote(input: { prompt: string; imageCount: number }): Promise<NoteOutput> {
  const sys = [
    '你是小红书服饰类账号的内容策划。输出必须是 JSON：{"title":"...","body":"...","tags":["..."]}。',
    'title 不超过 20 字，不含链接与价格；body 为 4~5 段中文口语文案，段间空行；tags 为 8-12 个词，不带 #。',
    '不得出现绝对化用语与违禁词，不得承诺显瘦显高等绝对效果。',
  ].join(' ');

  const user = [
    `这次出图的内容方向（来自用户提示词）：\n${input.prompt.slice(0, 1200)}`,
    `一共 ${input.imageCount} 张图，请围绕同一套穿搭写一篇笔记。`,
  ].join('\n');

  const raw = await chat([{ role: 'system', content: sys }, { role: 'user', content: user }], { json: true, temperature: 0.9 });
  const parsed = safeJson(raw);
  return {
    title: String(parsed.title ?? '').slice(0, 20),
    body: String(parsed.body ?? '').slice(0, 800),
    tags: Array.isArray(parsed.tags) ? parsed.tags.map((t) => String(t).replace(/^#/, '')).slice(0, 12) : [],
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

/** 没有配置文案模型时的初稿 */
export function fallbackNote(prompt: string): NoteOutput {
  const keyword = (prompt.match(/[一-龥]{2,6}(?:风|感|系|风)/)?.[0] ?? '这套').trim();
  return {
    title: `${keyword}穿搭｜今天这套太绝了`.slice(0, 20),
    body: [
      `这套${keyword}最近真的穿到停不下来，${keyword} look 完全没有门槛。`,
      '',
      '之前也试过很多搭配，不是显矮就是太正式，这套的比例刚好。',
      '',
      '单品都是基础款但版型材质都在线，配饰一加整套就完整了，出片也很自然。',
      '',
      '体感尺码：正常码，版型偏宽松，参考身高体重再对照尺码表，供参考以实物为准。',
      '',
      '你们更爱通勤穿还是周末穿？评论区告诉我～',
    ].join('\n'),
    tags: ['今日穿搭', '韩系穿搭', '通勤穿搭', '女装分享', 'OOTD', '穿搭日记', '平价穿搭', '显高穿搭'],
  };
}
