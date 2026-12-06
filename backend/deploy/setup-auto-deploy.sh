#!/usr/bin/env bash
#
# 升学有据 —— 一次性设置：让 GitHub Actions 能登录这台服务器，推送后自动更新网站
#
# 在服务器上用 root 运行：
#   sudo bash backend/deploy/setup-auto-deploy.sh <服务器公网IP> [SSH端口，默认22] [登录用户，默认root]
# 例：
#   sudo bash backend/deploy/setup-auto-deploy.sh 1.2.3.4
#   sudo bash backend/deploy/setup-auto-deploy.sh 1.2.3.4 22 ubuntu   （服务器不允许 root 用 SSH 登录时）
#
# 做的事：生成一把只给 GitHub 用的新钥匙，把公钥加进该用户的 authorized_keys，
# 然后打印要填进 GitHub 仓库 Secrets 的 5 个值。私钥打印后立刻从服务器上删除。
# 想停用自动部署：删掉 authorized_keys 里注释为 github-actions-deploy@shengxue 的那一行。
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; NC='\033[0m'
fail() { echo -e "${RED}[fail]${NC} $*" >&2; exit 1; }

HOST="${1:-}"
PORT="${2:-22}"
USER_NAME="${3:-root}"

[ "$(id -u)" -eq 0 ] || fail "请用 root 运行：sudo bash backend/deploy/setup-auto-deploy.sh <服务器公网IP>"
[ -n "${HOST}" ] || fail "用法：sudo bash backend/deploy/setup-auto-deploy.sh <服务器公网IP> [SSH端口] [登录用户]"
[ -f /opt/shengxue/data/app.db ] || fail "这台服务器还没有部署过网站，请先运行 deploy.sh"
id "${USER_NAME}" >/dev/null 2>&1 || fail "用户 ${USER_NAME} 不存在"
HOME_DIR="$(getent passwd "${USER_NAME}" | cut -d: -f6)"
GROUP_NAME="$(id -gn "${USER_NAME}")"

if [ "${USER_NAME}" = "root" ]; then
  if [ "$(sshd -T 2>/dev/null | awk '$1 == "permitrootlogin" {print $2}')" = "no" ]; then
    fail "这台服务器不允许 root 用 SSH 登录。请改用有 sudo 权限的用户，例如：sudo bash $0 ${HOST} ${PORT} ubuntu"
  fi
else
  sudo -n -u "${USER_NAME}" sudo -n true 2>/dev/null || fail "用户 ${USER_NAME} 不能免密码使用 sudo，自动更新需要它（或改用 root）"
fi

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT
ssh-keygen -t ed25519 -N '' -C 'github-actions-deploy@shengxue' -f "${TMP}/key" -q

install -d -m 700 -o "${USER_NAME}" -g "${GROUP_NAME}" "${HOME_DIR}/.ssh"
AUTH="${HOME_DIR}/.ssh/authorized_keys"
touch "${AUTH}"
cat "${TMP}/key.pub" >> "${AUTH}"
chown "${USER_NAME}:${GROUP_NAME}" "${AUTH}"
chmod 600 "${AUTH}"

if [ "${PORT}" = "22" ]; then HOST_SPEC="${HOST}"; else HOST_SPEC="[${HOST}]:${PORT}"; fi
KNOWN="$(for f in /etc/ssh/ssh_host_*_key.pub; do echo "${HOST_SPEC} $(cut -d' ' -f1,2 "${f}")"; done)"

cat <<OUT

$(echo -e "${GREEN}已把新公钥加到 ${AUTH}${NC}")

在 GitHub 打开仓库 → Settings → Secrets and variables → Actions → New repository secret，
逐个新建下面 5 项（名字照抄，值整段复制，多行的也整段复制）：

━━━━━━━━ DEPLOY_HOST ━━━━━━━━
${HOST}

━━━━━━━━ DEPLOY_PORT ━━━━━━━━
${PORT}

━━━━━━━━ DEPLOY_USER ━━━━━━━━
${USER_NAME}

━━━━━━━━ DEPLOY_KNOWN_HOSTS ━━━━━━━━
${KNOWN}

━━━━━━━━ DEPLOY_SSH_KEY ━━━━━━━━
$(cat "${TMP}/key")

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

填好后：仓库 → Actions → “自动部署” → Run workflow，手动跑一次确认能通。
私钥已从服务器上删除，只存在于上面这段输出里；关掉终端前确认已经填进 GitHub。
OUT
