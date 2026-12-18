# ExamWatch

ExamWatch is a role-based prototype for reporting and escalating suspected examination malpractice in Sierra Leone. Invigilators, WAEC liaison officers and Ministry (MBSSE) staff each get their own view. It works offline and can be installed on a phone.

This repository holds the production deployment of the prototype: a small Node.js server, Docker packaging, PM2 process management, an Nginx reverse proxy and a GitHub Actions pipeline.

Live site: https://your-domain-here

## Important limits

- The app stores data in the browser (localStorage). Nothing is shared between users or devices.
- Login runs in the browser and is for demonstration only. Do not enter real candidate data.
- The SMS fallback is simulated. The WhatsApp bot works with a built-in simulator, and is not yet connected to a real WhatsApp number.
- Reports that arrive through the WhatsApp bot are saved on the server, not in the browser.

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
| `lib/`, `tests/` | WhatsApp bot: conversation flow, webhook router, storage, automated tests |
| `scripts/simulate-whatsapp.js` | Chat with the bot from the terminal, no WhatsApp needed |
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

## WhatsApp reporting bot

People send the start word (2220 by default, set with `START_KEYWORD`) to the ExamWatch WhatsApp number and then answer a short chat. Any other first message gets a short menu. The bot asks for the district, exam centre, exam and paper, date and time, what happened, and whether the reporter saw it or was told. It shows a summary, and after the reporter replies YES it saves the report and gives a reference such as `EW-ABC12`. Sending `STATUS EW-ABC12` checks a report. `CANCEL` stops a report.

How it works:

```
WhatsApp -> Meta Cloud API -> POST /webhook/whatsapp -> conversation flow -> data/store.json
Staff tools -> GET /api/reports and PATCH /api/reports/:ref (x-api-key header)
```

Privacy and safety choices:

- Phone numbers are never saved. A one-way hash links the messages of one chat together.
- The staff list never includes any reporter details.
- In production the webhook refuses any request that is not signed with `WHATSAPP_APP_SECRET`.
- Repeated messages from WhatsApp are ignored, and each chat is limited to 5 reports a day.
- Reports are kept in `data/`, which is not committed to Git.
- Staff can change a report's status (Received, Under review, Escalated, Resolved, Closed) with an optional short note. The reporter sees it by sending `STATUS` with their reference. Because phone numbers are not stored, the bot cannot message people first.

Try it without WhatsApp. Start the server, then in a second terminal run `node scripts/simulate-whatsapp.js http://localhost:3000/webhook/whatsapp` and chat as a pretend reporter. Run the automated tests with `npm test`.

Going live needs a Meta developer account, a WhatsApp Business number and a public HTTPS address for the webhook. The values go in `.env` (see `.env.example`).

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
