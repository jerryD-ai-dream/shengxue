#!/usr/bin/env bash
#
# 升学有据 —— 日常更新（GitHub Actions 每次推送后自动调用，也可以手动运行）
#
# 用法（在 backend/ 和 preview/ 并列的目录里，用 root 执行）：
#   sudo bash backend/deploy/update.sh
#
# 只做这几件事：
#   1. 有新的数据库迁移时，先备份数据库（只保留最近 2 份，库约 4 GB）
#   2. 同步代码和网页（不同步 source-data：官方原件只在导入数据时用）
#   3. 执行迁移；依赖有变化才重装
#   4. 重启服务并自检；自检不过就自动恢复上一版代码，网站继续运行
#
# 不装系统软件、不改 Nginx/HTTPS、不改 .env、不导入数据。第一次上线请用 deploy.sh。
# 同步排除的目录要和 deploy.sh 保持一致（这里多排除了 source-data）。
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/opt/shengxue}"
SERVICE="${SERVICE:-shengxue-api}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8787/api/products}"
KEEP_BACKUPS=2
ROLLBACK_TAR="${APP_DIR}.rollback.tar"
DB="${APP_DIR}/data/app.db"

GREEN='\033[0;32m'; YELLOW='\033[0;33m'; RED='\033[0;31m'; NC='\033[0m'
step() { echo -e "${GREEN}==>${NC} $*"; }
warn() { echo -e "${YELLOW}[warn]${NC} $*"; }
fail() { echo -e "${RED}[fail]${NC} $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "请用 root 运行：sudo bash backend/deploy/update.sh"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PREVIEW_DIR="${SRC_DIR}/../preview"
[ -d "${PREVIEW_DIR}" ] || fail "找不到 ${PREVIEW_DIR}：请在完整仓库或发布包里运行（backend/ 和 preview/ 并列）"
[ -f "${DB}" ] || fail "${DB} 不存在：第一次上线请用 deploy.sh"
[ -f "${APP_DIR}/.env" ] || fail "${APP_DIR}/.env 不存在：第一次上线请用 deploy.sh"
for cmd in node sqlite3 curl tar systemctl; do
  command -v "$cmd" >/dev/null 2>&1 || fail "缺少命令 ${cmd}：第一次上线请用 deploy.sh"
done

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS -o /dev/null --max-time 3 "${HEALTH_URL}" 2>/dev/null && return 0
    sleep 1
  done
  return 1
}

step "更新来源 ${SRC_DIR}（版本 ${RELEASE_SHA:-手动}）"

# ------------------------------------------------------------ 数据库：有新迁移才备份
# 用新代码里的迁移文件检查（只读），这时线上代码还没动，备份失败可以直接退出。
set +e
node --experimental-sqlite "${SRC_DIR}/deploy/migrate.mjs" "${DB}" --check
CHECK=$?
set -e
case "${CHECK}" in
  0)  step "没有新的数据库迁移，跳过备份" ;;
  10)
    # 先删到只剩 KEEP_BACKUPS-1 份旧备份，再做新备份
    { ls -1t "${APP_DIR}"/data/app.db.bak-* 2>/dev/null || true; } | tail -n +"${KEEP_BACKUPS}" | xargs -r rm -f --
    NEED=$(( $(stat -c %s "${DB}") * 12 / 10 ))
    AVAIL=$(df -PB1 "${APP_DIR}/data" | awk 'NR==2 {print $4}')
    [ "${AVAIL}" -gt "${NEED}" ] || fail "磁盘剩余 $((AVAIL / 1048576)) MB，不够备份数据库（需要约 $((NEED / 1048576)) MB）。线上没有改动。"
    BACKUP="${DB}.bak-$(date +%Y%m%d%H%M%S)"
    sqlite3 "${DB}" ".backup '${BACKUP}'"
    step "已备份数据库：${BACKUP}"
    ;;
  *)  fail "检查数据库迁移失败（退出码 ${CHECK}），线上没有改动" ;;
esac

# ------------------------------------------------------------ 保存当前版本
step "保存当前代码，自检失败时用来恢复"
tar -C "${APP_DIR}" -cf "${ROLLBACK_TAR}" \
  --exclude='./data' --exclude='./logs' --exclude='./node_modules' --exclude='./source-data' \
  --exclude='./.env' --exclude='./public/legacy.new' --exclude='./public/legacy.old' .

rollback() {
  trap - ERR
  warn "更新没有成功，恢复上一版代码"
  rm -rf "${APP_DIR}/public/legacy"
  tar -C "${APP_DIR}" -xf "${ROLLBACK_TAR}"
  systemctl restart "${SERVICE}" || true
  if healthy; then
    warn "已恢复上一版，网站照常运行。数据库没有回退（迁移只加表和字段，旧代码可以继续用）。"
  else
    echo -e "${RED}[fail]${NC} 恢复后服务仍没有响应，请登录服务器查看：tail -50 ${APP_DIR}/logs/api.error.log" >&2
  fi
  exit 1
}
trap rollback ERR

# ------------------------------------------------------------ 同步代码和网页
OLD_PKG="$(sha256sum "${APP_DIR}/package.json" 2>/dev/null | cut -d' ' -f1 || true)"

step "同步代码"
tar -C "${SRC_DIR}" -cf - \
  --exclude='./node_modules' \
  --exclude='./.git' \
  --exclude='./.next' \
  --exclude='./dist' \
  --exclude='./data' \
  --exclude='./logs' \
  --exclude='./outputs' \
  --exclude='./seed-data' \
  --exclude='./source-data' \
  --exclude='./source-data-not-for-deploy' \
  --exclude='./.wrangler' \
  --exclude='./.dev.vars' \
  --exclude='./.alipay-sandbox.json' \
  --exclude='./.env' \
  --exclude='./.sites-runtime' \
  --exclude='./.openai' \
  . | tar -C "${APP_DIR}" -xf -
cp "${APP_DIR}/deploy/package.deploy.json" "${APP_DIR}/package.json"

step "发布网页 preview/ → ${APP_DIR}/public/legacy"
rm -rf "${APP_DIR}/public/legacy.new" "${APP_DIR}/public/legacy.old"
mkdir -p "${APP_DIR}/public/legacy.new"
tar -C "${PREVIEW_DIR}" -cf - . | tar -C "${APP_DIR}/public/legacy.new" -xf -
[ -d "${APP_DIR}/public/legacy" ] && mv "${APP_DIR}/public/legacy" "${APP_DIR}/public/legacy.old"
mv "${APP_DIR}/public/legacy.new" "${APP_DIR}/public/legacy"
rm -rf "${APP_DIR}/public/legacy.old"

# ------------------------------------------------------------ 迁移与依赖
if [ "${CHECK}" -eq 10 ]; then
  step "执行数据库迁移"
  node --experimental-sqlite "${APP_DIR}/deploy/migrate.mjs" "${DB}"
fi

NEW_PKG="$(sha256sum "${APP_DIR}/package.json" | cut -d' ' -f1)"
if [ "${OLD_PKG}" != "${NEW_PKG}" ] || [ ! -d "${APP_DIR}/node_modules" ]; then
  step "依赖有变化，重新安装"
  (cd "${APP_DIR}" && npm install --omit=dev --no-audit --no-fund --loglevel=error)
else
  step "依赖没有变化，跳过安装"
fi

# ------------------------------------------------------------ 重启与自检
step "重启服务"
systemctl restart "${SERVICE}"
if ! healthy; then
  echo -e "${RED}[fail]${NC} 自检没通过：${HEALTH_URL} 30 秒内没有返回 200" >&2
  tail -20 "${APP_DIR}/logs/api.error.log" 2>/dev/null || true
  rollback
fi
trap - ERR

echo "${RELEASE_SHA:-手动} $(date '+%Y-%m-%d %H:%M:%S')" > "${APP_DIR}/RELEASE"
rm -f "${ROLLBACK_TAR}"
step "更新完成：${HEALTH_URL} → 200（版本记录在 ${APP_DIR}/RELEASE）"
