#!/usr/bin/env bash
#
# 升学有据 —— Ubuntu 服务器一键部署
#
# 用法（在解压后的项目根目录执行）：
#   sudo DOMAIN=sxyjai.com bash deploy/deploy.sh
#
# 做的事：
#   1. 装 Nginx、Node 22、sqlite3
#   2. 把代码同步到 /opt/shengxue
#   3. 首次导入本地 D1 数据库
#   4. 装依赖、注册 systemd 服务、配置 Nginx
#
set -euo pipefail

APP_DIR="/opt/shengxue"
SERVICE="shengxue-api"
DOMAIN="${DOMAIN:-sxyjai.com}"
NODE_MAJOR=22

GREEN='\033[0;32m'; YELLOW='\033[0;33m'; RED='\033[0;31m'; NC='\033[0m'
step() { echo -e "${GREEN}==>${NC} $*"; }
warn() { echo -e "${YELLOW}[warn]${NC} $*"; }
fail() { echo -e "${RED}[fail]${NC} $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "请用 root 运行：sudo DOMAIN=${DOMAIN} bash deploy/deploy.sh"
command -v apt-get >/dev/null 2>&1 || fail "本脚本面向 Ubuntu/Debian。Alibaba Cloud Linux 请手动安装 nginx 与 nodejs 后复用后续步骤。"

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
step "源目录 ${SRC_DIR}"

# ------------------------------------------------------------ 系统组件
step "更新软件源并安装基础组件"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates nginx sqlite3 tar

CURRENT_MAJOR="$(node -v 2>/dev/null | sed 's/^v//' | cut -d. -f1 || echo 0)"
if [ "${CURRENT_MAJOR:-0}" -lt "${NODE_MAJOR}" ]; then
  step "安装 Node ${NODE_MAJOR}.x"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y -qq nodejs
fi
step "Node 版本 $(node -v)"

# ------------------------------------------------------------ 同步代码
step "创建目录 ${APP_DIR}"
mkdir -p "${APP_DIR}/data" "${APP_DIR}/logs"

step "同步代码（排除 node_modules、本地数据与缓存）"
tar -C "${SRC_DIR}" -cf - \
  --exclude='./node_modules' \
  --exclude='./.git' \
  --exclude='./.next' \
  --exclude='./dist' \
  --exclude='./data' \
  --exclude='./logs' \
  --exclude='./outputs' \
  --exclude='./seed-data' \
  --exclude='./source-data-not-for-deploy' \
  --exclude='./.wrangler' \
  --exclude='./.dev.vars' \
  --exclude='./.alipay-sandbox.json' \
  --exclude='./.env' \
  --exclude='./.sites-runtime' \
  --exclude='./.openai' \
  . | tar -C "${APP_DIR}" -xf -

# 网页在仓库根目录的 preview/，Nginx 和 server.mjs 从 public/legacy 读取。
# 先复制到临时目录再整体替换，避免更新中途出现缺文件的页面。
PREVIEW_DIR="${SRC_DIR}/../preview"
if [ -d "${PREVIEW_DIR}" ]; then
  step "发布网页 preview/ → ${APP_DIR}/public/legacy"
  mkdir -p "${APP_DIR}/public"
  rm -rf "${APP_DIR}/public/legacy.new"
  mkdir -p "${APP_DIR}/public/legacy.new"
  tar -C "${PREVIEW_DIR}" -cf - . | tar -C "${APP_DIR}/public/legacy.new" -xf -
  rm -rf "${APP_DIR}/public/legacy.old"
  [ -d "${APP_DIR}/public/legacy" ] && mv "${APP_DIR}/public/legacy" "${APP_DIR}/public/legacy.old"
  mv "${APP_DIR}/public/legacy.new" "${APP_DIR}/public/legacy"
  rm -rf "${APP_DIR}/public/legacy.old"
elif [ ! -d "${APP_DIR}/public/legacy" ]; then
  fail "找不到网页目录 ${PREVIEW_DIR}：请在完整仓库里运行（backend/ 和 preview/ 并列）"
fi

# 部署用 package.json（type: module，让 server-api/*.js 按 ESM 解析）
cp "${APP_DIR}/deploy/package.deploy.json" "${APP_DIR}/package.json"

# ------------------------------------------------------------ 数据库
if [ ! -f "${APP_DIR}/data/app.db" ]; then
  LOCAL_DB="$(find "${SRC_DIR}/.wrangler/state/v3/d1" -name '*.sqlite' ! -name 'metadata.sqlite' 2>/dev/null | head -n1 || true)"
  if [ -n "${LOCAL_DB}" ]; then
    cp "${LOCAL_DB}" "${APP_DIR}/data/app.db"
    step "已导入本地 D1 数据库：$(basename "${LOCAL_DB}")"
  else
    # 没有本地 D1 导出文件时，必须按 drizzle 迁移建表。
    # 直接留空库会导致所有接口 500（no such table: users）。
    step "未找到本地 D1 库，按 drizzle 迁移脚本建表"
    node --experimental-sqlite "${APP_DIR}/deploy/init-db.mjs" "${APP_DIR}/data/app.db"
  fi
else
  step "检测到已有数据库，跳过导入"
fi

# 每次部署都补跑新增的迁移；先备份，迁移失败时整个部署中止，旧服务继续运行。
BACKUP="${APP_DIR}/data/app.db.bak-$(date +%Y%m%d%H%M%S)"
sqlite3 "${APP_DIR}/data/app.db" ".backup '${BACKUP}'"
step "已备份数据库：${BACKUP}"
node --experimental-sqlite "${APP_DIR}/deploy/migrate.mjs" "${APP_DIR}/data/app.db"

# ------------------------------------------------------------ 依赖
step "安装服务端依赖（alipay-sdk、pdfmake）"
cd "${APP_DIR}"
npm install --omit=dev --no-audit --no-fund --loglevel=error

# ------------------------------------------------------------ 环境变量
if [ ! -f "${APP_DIR}/.env" ]; then
  cp "${APP_DIR}/deploy/.env.example" "${APP_DIR}/.env"
  chmod 600 "${APP_DIR}/.env"
  # 会话密钥随机生成，避免忘记填导致登录全部失效
  SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")"
  sed -i "s|^SESSION_SIGNING_SECRET=.*|SESSION_SIGNING_SECRET=${SECRET}|" "${APP_DIR}/.env"
  step "已生成 .env，并写入随机会话密钥"
  warn "支付宝、短信等参数仍需人工填写；当前 PAYMENTS_ENABLED=false 属正常"
else
  step "检测到已有 .env，保持不变"
fi

# ------------------------------------------------------------ systemd
step "写入 systemd 服务"
cat > "/etc/systemd/system/${SERVICE}.service" <<UNIT
[Unit]
Description=Shengxue API (Cloudflare Worker on Node)
After=network.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
ExecStart=/usr/bin/node --experimental-sqlite ${APP_DIR}/deploy/server.mjs
Restart=always
RestartSec=3
LimitNOFILE=65535
StandardOutput=append:${APP_DIR}/logs/api.log
StandardError=append:${APP_DIR}/logs/api.error.log

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable "${SERVICE}" >/dev/null 2>&1 || true
systemctl restart "${SERVICE}"

# ------------------------------------------------------------ Nginx
# 已有配置且和模板不同（例如配好了 HTTPS 证书）就不覆盖，新模板另存为 .new 供对照。
NGINX_CONF="/etc/nginx/conf.d/shengxue.conf"
NGINX_NEW="$(sed "s/__DOMAIN__/${DOMAIN}/g" "${APP_DIR}/deploy/nginx.conf")"
if [ -f "${NGINX_CONF}" ] && [ "$(cat "${NGINX_CONF}")" != "${NGINX_NEW}" ]; then
  printf '%s\n' "${NGINX_NEW}" > "/etc/nginx/shengxue.conf.new"
  warn "已有 Nginx 配置（可能含 HTTPS），保持不变；新模板另存为 /etc/nginx/shengxue.conf.new"
else
  step "写入 Nginx 站点配置"
  printf '%s\n' "${NGINX_NEW}" > "${NGINX_CONF}"
fi
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

# ------------------------------------------------------------ 自检
step "等待服务就绪"
for i in $(seq 1 20); do
  if curl -fsS -o /dev/null "http://127.0.0.1:8787/api/products" 2>/dev/null; then
    break
  fi
  sleep 0.5
done

echo ""
step "服务状态"
systemctl --no-pager --lines=5 status "${SERVICE}" || true

echo ""
step "接口自检"
CODE="$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/api/products || echo 000)"
echo "    /api/products → HTTP ${CODE}"
if [ "${CODE}" != "200" ]; then
  warn "接口未返回 200，检查日志：tail -50 ${APP_DIR}/logs/api.error.log"
fi

echo ""
step "完成。核对清单："
cat <<CHECK
    1. 直接访问 http://<公网IP>/ 应看到首页（nginx root 即 public/legacy，没有 /legacy 前缀）
    2. 直接访问 http://<公网IP>/api/products 应返回 200 与产品 JSON
    3. 第一次部署：先在网站上注册你自己的账号，再导入全部官方数据（本机实测约 9 分钟，可重复执行）：
         cd ${APP_DIR} && node --experimental-sqlite deploy/import-all.mjs data/app.db --by <你的登录名>
    4. 编辑 ${APP_DIR}/.env：填 QWEN_API_KEY、REPORTS_ENABLED=true；
       配好 HTTPS 后 APP_ORIGIN=https://${DOMAIN}（备案通过前不要做域名解析）→ systemctl restart ${SERVICE}
    5. 日志：tail -f ${APP_DIR}/logs/api.error.log
CHECK
