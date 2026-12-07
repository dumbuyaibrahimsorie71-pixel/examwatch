#!/usr/bin/env bash
# Runs on the VPS. Pulls the latest code, restarts the app, checks health,
# and goes back to the previous commit if the new release does not come up.
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/examwatch}"
BRANCH="${BRANCH:-main}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/health}"

cd "$APP_DIR"
PREVIOUS=$(git rev-parse HEAD)
echo "$PREVIOUS" > .last_good

git fetch origin "$BRANCH"
git reset --hard "origin/$BRANCH"
NEW=$(git rev-parse --short HEAD)

npm ci --omit=dev
APP_VERSION="$NEW" pm2 reload ecosystem.config.js --update-env || APP_VERSION="$NEW" pm2 start ecosystem.config.js --update-env

healthy() {
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS "$HEALTH_URL" > /dev/null; then return 0; fi
    sleep 2
  done
  return 1
}

if healthy; then
  git tag -f "deployed-$(date +%Y%m%d-%H%M%S)-$NEW" > /dev/null
  echo "Deployed $NEW and the health check passed."
else
  echo "Health check failed. Rolling back to $PREVIOUS."
  git reset --hard "$PREVIOUS"
  npm ci --omit=dev
  APP_VERSION="rollback" pm2 reload ecosystem.config.js --update-env
  exit 1
fi
