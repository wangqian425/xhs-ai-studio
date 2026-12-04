import path from 'node:path';

/**
 * 全应用唯一的「图片存放根目录」。
 *
 * 为什么要单独抽一个模块：
 * Next.js 的 standalone 产物（.next/standalone/server.js）启动时会执行
 * `process.chdir(__dirname)`，把进程的 cwd 变成 `.next/standalone`。
 * 而 worker 是用 tsx 直接跑源码，cwd 是项目根目录。
 * 如果两边各自用 `path.resolve(process.cwd(), LOCAL_STORAGE_DIR)`，
 * web 会去 `.next/standalone/.data/uploads` 找图，worker 却写在
 * `<项目根>/.data/uploads`，于是页面上所有成片都是 404。
 *
 * 这里统一按下面的优先级解析根目录，保证 web 与 worker 落到同一个绝对路径：
 *   1. LOCAL_STORAGE_DIR 是绝对路径 → 直接使用（生产推荐）
 *   2. 相对路径 → 基于应用根目录解析：
 *        APP_ROOT（显式指定）→ pm_cwd（PM2 注入的应用根目录）→ process.cwd()
 */

/** 应用根目录（代码所在的项目目录），不是进程 cwd */
function appRoot(): string {
  const explicit = process.env.APP_ROOT?.trim();
  if (explicit) return path.resolve(explicit);

  // PM2 会把应用的工作目录注入到 pm_cwd，即使进程后来 chdir 了它也不变
  const pmCwd = process.env.pm_cwd?.trim();
  if (pmCwd) return path.resolve(pmCwd);

  return process.cwd();
}

/** 解析后的绝对存储根目录 */
export const STORAGE_ROOT: string = (() => {
  const raw = process.env.LOCAL_STORAGE_DIR?.trim() || '.data/uploads';
  if (path.isAbsolute(raw)) return path.normalize(raw);
  return path.resolve(appRoot(), raw);
})();

/** 把存储内的相对 key 拼成绝对路径 */
export function storagePath(key: string): string {
  return path.join(STORAGE_ROOT, key);
}
