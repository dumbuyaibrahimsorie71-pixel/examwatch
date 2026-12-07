#!/usr/bin/env bash
# Manual rollback on the VPS. Usage: ./scripts/rollback.sh <commit-or-tag>
set -euo pipefail
TARGET="${1:?Give a commit hash or tag to roll back to}"
cd "${APP_DIR:-$HOME/examwatch}"
git fetch origin
git reset --hard "$TARGET"
npm ci --omit=dev
APP_VERSION="$(git rev-parse --short HEAD)" pm2 reload ecosystem.config.js --update-env
curl -fsS http://127.0.0.1:3000/health && echo && echo "Rolled back to $TARGET"
