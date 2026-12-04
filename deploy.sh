#!/usr/bin/env bash
#
# 服务器一键更新脚本。
#
#   ./deploy.sh            # 拉代码 → 装依赖 → 建表 → 构建 → 重启
#   SKIP_DB_PUSH=1 ./deploy.sh   # 本次 schema 没变，跳过数据库同步
#
# 任何一步失败立即退出（set -e），保证不会把半成品进程推上线。
#
set -euo pipefail

cd "$(dirname "$0")"

BRANCH="${BRANCH:-main}"

echo "==> [1/6] 拉取代码（分支：$BRANCH）"
git pull origin "$BRANCH"

echo "==> [2/6] 安装依赖"
# 必须带 --include=dev：
#   - prisma（CLI）在 devDependencies 里，下面第 3/4 步的 npx prisma 要用它
#   - 服务器上如果设了 NODE_ENV=production，npm ci 会默认跳过 devDependencies，
#     导致 npx prisma 去临时下载，或直接失败
npm ci --include=dev

echo "==> [3/6] 生成 Prisma 客户端"
npx prisma generate

echo "==> [4/6] 同步数据库结构"
if [ "${SKIP_DB_PUSH:-0}" = "1" ]; then
  echo "    （已通过 SKIP_DB_PUSH=1 跳过）"
else
  # schema 没变时这一步是空操作，不会丢数据。
  # 真正会删列的变更，建议先备份再执行。
  npx prisma db push --accept-data-loss
fi

echo "==> [5/6] 构建"
# 内存不足时 Next.js 会报 3221225477，可临时改成：
# NODE_OPTIONS=--max-old-space-size=6144 npm run build
npm run build

echo "==> [6/6] 重启进程"
# 用 startOrReload 而不是 restart：改了 ecosystem.config.cjs 也会生效
if [ -f ecosystem.config.cjs ]; then
  pm2 startOrReload ecosystem.config.cjs
else
  pm2 restart all
fi
pm2 save

echo
echo "==> 更新完成，当前状态："
pm2 status
