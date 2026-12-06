/**
 * PM2 进程配置（裸机部署，不走 Docker）。
 *
 *   pm2 startOrReload ecosystem.config.cjs
 *   pm2 save && pm2 startup
 *
 * 关键点：
 *   1. web 与 worker 必须指向同一个图片目录（LOCAL_STORAGE_DIR），
 *      否则 worker 写进去的成片，web 读不到，页面上全是 404。
 *   2. LOCAL_STORAGE_DIR 用绝对路径。Next.js 的 standalone 产物启动时会
 *      执行 process.chdir(__dirname)，相对路径会被解析到 .next/standalone 下，
 *      与 worker 所在的目录不一致。
 *   3. APP_ROOT 显式指定应用根目录，保证相对路径也能落到同一个地方。
 */

const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = process.env.APP_ROOT || '/opt/xhs-ai-studio';
const STORAGE_DIR = process.env.LOCAL_STORAGE_DIR || `${APP_ROOT}/.data/uploads`;
// env_file 必须用绝对路径：PM2 守护进程自己的 cwd 是 /root，
// 写相对路径 '.env' 会去找 /root/.env（不存在），
// 于是进程拿不到 DATABASE_URL，接口全部 500。
const ENV_FILE = `${APP_ROOT}/.env`;

/**
 * 自己解析 .env 并塞进 env。
 *
 * 为什么不用 PM2 的 env_file：
 * PM2 7.1.3 在本机实测没有把 env_file 的变量注入到子进程里
 * （进程 environ 里连 NODE_ENV / PORT 都没有），
 * 结果就是 Prisma 报 "Environment variable not found: DATABASE_URL"，接口全 500。
 * 与其依赖 PM2 的实现细节，不如自己读——行为完全可控。
 */
function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key) continue;
    let value = line.slice(eq + 1).trim();
    // 去掉成对的引号
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const fileEnv = loadEnvFile(ENV_FILE);

module.exports = {
  apps: [
    {
      name: 'xhs-web',
      script: '.next/standalone/server.js',
      cwd: APP_ROOT,
      env_file: ENV_FILE,
      env: {
        ...fileEnv,
        NODE_ENV: 'production',
        PORT: '3000',
        APP_ROOT,
        LOCAL_STORAGE_DIR: STORAGE_DIR,
      },
    },
    {
      name: 'xhs-worker',
      // 用 npm run worker 启动（和 Dockerfile 的 CMD ["npm", "run", "worker"] 一致）。
      // 不要用 interpreter: 'tsx' —— PM2 会在 PATH 里找名为 tsx 的可执行文件，
      // 而 npm 包 tsx 装出来的是 node_modules/.bin/tsx，PM2 找不到会报
      // "Interpreter tsx is NOT AVAILABLE in PATH"，导致 worker 起不来，
      // 页面上任务永远卡在「生成中」（因为队列里没有消费者）。
      script: 'npm',
      args: 'run worker',
      cwd: APP_ROOT,
      env_file: ENV_FILE,
      env: {
        ...fileEnv,
        NODE_ENV: 'production',
        APP_ROOT,
        LOCAL_STORAGE_DIR: STORAGE_DIR,
      },
    },
  ],
};
