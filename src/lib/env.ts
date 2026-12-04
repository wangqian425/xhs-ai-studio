
function num(v: string | undefined, fallback: number) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const env = {
  DATABASE_URL: process.env.DATABASE_URL ?? '',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6380',
  STORAGE_DRIVER: process.env.STORAGE_DRIVER ?? 'local',
  LOCAL_STORAGE_DIR: process.env.LOCAL_STORAGE_DIR ?? '.data/uploads',
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY ?? '',
  MAX_CONCURRENCY: num(process.env.MAX_CONCURRENCY, 3),
  TASK_RETRY_LIMIT: num(process.env.TASK_RETRY_LIMIT, 3),
  TEXT_API_BASE_URL: process.env.TEXT_API_BASE_URL ?? 'https://api.deepseek.com/v1',
  TEXT_API_KEY: process.env.TEXT_API_KEY ?? '',
  TEXT_MODEL: process.env.TEXT_MODEL ?? 'deepseek-chat',
  /** 可选：视觉模型（OpenAI 兼容），用于看图写文案；未配置则跳过 */
  VISION_API_BASE_URL: process.env.VISION_API_BASE_URL ?? '',
  VISION_API_KEY: process.env.VISION_API_KEY ?? '',
  VISION_MODEL: process.env.VISION_MODEL ?? '',
  /** 可选：站点对外访问地址，用于把站内相对路径拼成绝对链接 */
  APP_BASE_URL: process.env.APP_BASE_URL ?? '',
  BUILTIN_GEMINI_API_KEY: process.env.BUILTIN_GEMINI_API_KEY ?? '',
  BUILTIN_VOLC_API_KEY: process.env.BUILTIN_VOLC_API_KEY ?? '',
};
