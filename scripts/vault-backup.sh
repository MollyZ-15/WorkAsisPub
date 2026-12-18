#!/usr/bin/env bash
# vault-backup.sh — vault 目录 git 兜底备份
#
# 用法：挂到宿主机 cron，每晚执行一次，例如：
#   0 3 * * * /path/to/WorkAsis/scripts/vault-backup.sh >> /var/log/vault-backup.log 2>&1
#
# 前提：vault/ 已初始化为 git 仓库（脚本会在首次运行时自动 init）。

set -u

VAULT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/vault"

if [ ! -d "$VAULT_DIR/.git" ]; then
  git -C "$VAULT_DIR" init
fi

git -C "$VAULT_DIR" add -A
git -C "$VAULT_DIR" commit -m "nightly $(date -I)" || true
