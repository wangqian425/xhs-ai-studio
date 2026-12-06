#!/usr/bin/env bash
#
# CI 部署脚本（由 GitHub Actions 通过 SSH 调用）。
#
#   上游已完成：
#     - CI 上跑完 npm run build，产出 .next/standalone
#     - 产物打包成 /tmp/deploy.tar.gz（standalone 目录内容）
#     - 源码相关文件已放到 $DEPLOY_PATH/.deploy-source/
#
# 本脚本负责：
#     1. 解压产物到 .next/standalone（先备份旧的，出问题可回滚）
#     2. 更新 prisma / scripts / package.json 等需要跟代码走的文件
#     3. 同步数据库结构（schema 变了才需要）
#     4. 重启 PM2 两个进程
#
# 注意：这里不做 npm ci —— 依赖由服务器本地 node_modules 提供，
# 避免每次部署都重装依赖（服务器内存小，npm install 很吃内存）。
# 如果 package.json 的依赖变了，需要在服务器上另行执行 npm ci --include=dev。

set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/xhs-ai-studio}"
TARBALL=/tmp/standalone.tar.gz
SRC_DIR="$APP_ROOT/.deploy-source"
BACKUP_DIR="$APP_ROOT/.next-backup"

cd "$APP_ROOT"

log() { echo "[deploy-ci $(date +%H:%M:%S)] $*"; }

# ---- 1. 备份当前产物 ----
log "备份现有 standalone 产物"
rm -rf "$BACKUP_DIR"
if [ -d "$APP_ROOT/.next/standalone" ]; then
    cp -r "$APP_ROOT/.next/standalone" "$BACKUP_DIR"
    log "已备份到 $BACKUP_DIR"
else
    log "没有旧产物，跳过备份"
fi

# ---- 2. 解压新产物 ----
log "解压新产物到 .next/standalone"
rm -rf "$APP_ROOT/.next/standalone"
mkdir -p "$APP_ROOT/.next/standalone"
tar -xzf "$TARBALL" -C "$APP_ROOT/.next/standalone"
log "解压完成，standalone 大小: $(du -sh "$APP_ROOT/.next/standalone" | cut -f1)"

# ---- 3. 更新随代码走的文件 ----
log "更新源码侧文件"
if [ -d "$SRC_DIR" ]; then
    # worker 用 tsx 直接跑 src/，所以源码必须一起更新
    if [ -d "$SRC_DIR/src" ]; then
        rm -rf "$APP_ROOT/src"
        cp -r "$SRC_DIR/src" "$APP_ROOT/src"
        log "src/ 已更新"
    fi
    # prisma 目录：schema 和 seed 脚本
    if [ -d "$SRC_DIR/prisma" ]; then
        rm -rf "$APP_ROOT/prisma"
        cp -r "$SRC_DIR/prisma" "$APP_ROOT/prisma"
        log "prisma/ 已更新"
    fi
    # postbuild 已执行过，这里同步一份保证下次本地构建也一致
    for f in scripts/postbuild.mjs scripts/deploy-ci.sh ecosystem.config.cjs deploy.sh package.json; do
        if [ -f "$SRC_DIR/$f" ]; then
            mkdir -p "$APP_ROOT/$(dirname "$f")"
            cp "$SRC_DIR/$f" "$APP_ROOT/$f"
        fi
    done
    chmod +x "$APP_ROOT/deploy.sh" "$APP_ROOT/scripts/deploy-ci.sh" 2>/dev/null || true
fi

# ---- 4. Prisma client 与数据库结构 ----
log "生成 Prisma client"
npx --no-install prisma generate

# standalone 产物里的 prisma 引擎是 CI 机器平台的（linux-x64），
# 和服务器一致；但保险起见，用服务器本地生成的引擎覆盖回去。
if [ -d "$APP_ROOT/node_modules/.prisma/client" ]; then
    if [ -d "$APP_ROOT/.next/standalone/node_modules/.prisma/client" ]; then
        cp -f "$APP_ROOT/node_modules/.prisma/client/"*.so \
              "$APP_ROOT/.next/standalone/node_modules/.prisma/client/" 2>/dev/null || true
        log "已用本地 Prisma 引擎覆盖 standalone 内的引擎"
    fi
fi

if [ "${SKIP_DB_PUSH:-0}" != "1" ]; then
    log "同步数据库结构"
    npx --no-install prisma db push --accept-data-loss
else
    log "已通过 SKIP_DB_PUSH=1 跳过数据库同步"
fi

# ---- 5. 重启服务 ----
log "重启 PM2 进程"
if [ -f "$APP_ROOT/ecosystem.config.cjs" ]; then
    pm2 startOrReload ecosystem.config.cjs
else
    pm2 restart all
fi
pm2 save

log "当前状态："
pm2 status

rm -f "$TARBALL"
rm -rf "$SRC_DIR"

log "部署完成"
