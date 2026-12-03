// next build 产出 standalone 目录后，把静态资源与 public 复制进去，
// 这样 `node .next/standalone/server.js` 单独启动也能正常加载 CSS/JS。
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const standalone = path.join(root, '.next', 'standalone');

if (!fs.existsSync(standalone)) {
  console.error('postbuild: 未找到 .next/standalone，跳过');
  process.exit(0);
}

function copyDir(from, to) {
  if (!fs.existsSync(from)) return false;
  fs.mkdirSync(to, { recursive: true });
  fs.cpSync(from, to, { recursive: true });
  return true;
}

const staticCopied = copyDir(path.join(root, '.next', 'static'), path.join(standalone, '.next', 'static'));
const publicCopied = copyDir(path.join(root, 'public'), path.join(standalone, 'public'));

console.log(`postbuild: static=${staticCopied ? 'ok' : 'skip'} public=${publicCopied ? 'ok' : 'skip'}`);
