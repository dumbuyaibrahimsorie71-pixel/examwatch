#!/usr/bin/env bash
# Cron example (every 5 minutes):  */5 * * * * /home/<user>/examwatch/scripts/uptime-check.sh
# Restarts the app through PM2 if /health stops answering, and writes a line to a log file.
URL="${HEALTH_URL:-http://127.0.0.1:3000/health}"
LOG="${LOG_FILE:-$HOME/examwatch-uptime.log}"
if curl -fsS --max-time 5 "$URL" > /dev/null; then
  echo "$(date -Is) up" >> "$LOG"
else
  echo "$(date -Is) DOWN, restarting" >> "$LOG"
  pm2 restart examwatch
fi
