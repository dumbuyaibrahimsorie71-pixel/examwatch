# ExamWatch

ExamWatch is a role-based prototype for reporting and escalating suspected examination malpractice in Sierra Leone. Invigilators, WAEC liaison officers and Ministry (MBSSE) staff each get their own view. It works offline and can be installed on a phone.

This repository holds the production deployment of the prototype: a small Node.js server, Docker packaging, PM2 process management, an Nginx reverse proxy and a GitHub Actions pipeline.

Live site: https://your-domain-here

## Important limits

- The app stores data in the browser (localStorage). Nothing is shared between users or devices.
- Login runs in the browser and is for demonstration only. Do not enter real candidate data.
- The SMS fallback is simulated and WhatsApp is not connected.

## How it is put together

```
Browser -> Nginx (80/443, HTTPS) -> Node server on 127.0.0.1:3000 (PM2) -> static app in /public
                                    Docker container on 127.0.0.1:3001 (same image, used for the container stage and CI)
```

## Repository layout

| Path | Purpose |
| --- | --- |
| `public/` | The ExamWatch app and its static files (WAEC watermark pattern included) |
| `server.js` | Express server, security headers, `/health` endpoint |
| `Dockerfile`, `docker-compose.yml` | Two-stage image, non-root user, health check |
| `ecosystem.config.js` | PM2 process definition |
| `nginx/examwatch.conf` | Reverse proxy, gzip, rate limiting |
| `scripts/harden.sh` | One-time server hardening (user, SSH, UFW, Fail2ban) |
| `scripts/deploy.sh` | Pull, restart, health check, automatic rollback, release tag |
| `scripts/rollback.sh` | Manual rollback to any commit or release tag |
| `scripts/uptime-check.sh` | Cron health check that restarts the app if it stops answering |
| `.github/workflows/deploy.yml` | Test, build and deploy on every push to `main` |

## Environment variables

Copy `.env.example` to `.env`. `NODE_ENV`, `PORT`, `HOST`, `APP_VERSION` and `BASE_PATH` are supported. `BASE_PATH` (for example `/examwatch/waec`) serves the app under that path. `WHATSAPP_NUMBER` (digits only, with country code) turns on the Report on WhatsApp button on the login page. The `.env` file is never committed.

## Run locally

```
npm install
npm start
```

Open http://localhost:3000 and http://localhost:3000/health.

## Docker

```
docker compose up -d --build
curl http://127.0.0.1:3001/health
```

## Deploying and rolling back

Pushing to `main` runs the pipeline. If the new release fails its health check, `deploy.sh` returns to the previous commit by itself. Every good release is tagged `deployed-<date>-<commit>`. To go back by hand:

```
git tag -l 'deployed-*'
./scripts/rollback.sh <tag>
```

## GitHub secrets needed

`VPS_HOST`, `VPS_USER` and `VPS_SSH_KEY` (a private key that is allowed to log in to the server).
