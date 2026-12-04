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

const APP_ROOT = process.env.APP_ROOT || '/opt/xhs-ai-studio';
const STORAGE_DIR = process.env.LOCAL_STORAGE_DIR || `${APP_ROOT}/.data/uploads`;

module.exports = {
  apps: [
    {
      name: 'xhs-web',
      script: '.next/standalone/server.js',
      cwd: APP_ROOT,
      env_file: '.env',
      env: {
        NODE_ENV: 'production',
        PORT: '3000',
        APP_ROOT,
        LOCAL_STORAGE_DIR: STORAGE_DIR,
      },
    },
    {
      name: 'xhs-worker',
      script: 'src/worker/index.ts',
      interpreter: 'tsx',
      cwd: APP_ROOT,
      env_file: '.env',
      env: {
        NODE_ENV: 'production',
        APP_ROOT,
        LOCAL_STORAGE_DIR: STORAGE_DIR,
      },
    },
  ],
};
