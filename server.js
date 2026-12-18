'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
require('./lib/env').loadEnv(); // reads the optional .env file before settings are used
const { Store } = require('./lib/store');
const { createWhatsAppRouter } = require('./lib/router');
const { getStartKeyword } = require('./lib/flow');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const NODE_ENV = process.env.NODE_ENV || 'development';
const APP_VERSION = process.env.APP_VERSION || 'dev';
// BASE_PATH lets the app live under a path such as /examwatch/waec. Default is the site root.
const MOUNT = (() => {
  const cleaned = (process.env.BASE_PATH || '/').replace(/^\/+|\/+$/g, '');
  return cleaned ? `/${cleaned}` : '';
})();
const startedAt = new Date();

const app = express();
app.disable('x-powered-by');
app.set('strict routing', true); // /path and /path/ are different, needed for the redirect below
app.set('trust proxy', 1); // Nginx sits in front of this process

// Security headers. HSTS is set by Nginx once HTTPS is active.
// The app keeps its scripts inline, so script-src needs 'unsafe-inline'.
app.use(
  helmet({
    hsts: false,
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    }
  })
);

// Health endpoint used by Docker, PM2 checks, the deploy script and uptime monitors.
function health(req, res) {
  res.set('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    app: 'examwatch',
    version: APP_VERSION,
    env: NODE_ENV,
    basePath: MOUNT || '/',
    startedAt: startedAt.toISOString(),
    uptimeSeconds: Math.round(process.uptime())
  });
}
app.get('/health', health);
if (MOUNT) app.get(`${MOUNT}/health`, health);

// Public settings the page can read. The WhatsApp number comes from the environment,
// so it is never stored in the repository.
function siteConfig(req, res) {
  res.set('Cache-Control', 'no-store');
  res.json({
    whatsappNumber: (process.env.WHATSAPP_NUMBER || '').replace(/\D/g, ''),
    startKeyword: getStartKeyword()
  });
}
app.get('/config.json', siteConfig);
if (MOUNT) app.get(`${MOUNT}/config.json`, siteConfig);

// WhatsApp reporting bot: webhook for Meta plus a protected list of reports for staff.
const store = new Store(process.env.DATA_DIR || path.join(__dirname, 'data'));
const whatsappRouter = createWhatsAppRouter({ store });
app.use(whatsappRouter);
if (MOUNT) app.use(MOUNT, whatsappRouter); // lets the staff page use a relative address

// The service worker and the shell must always be revalidated so new releases reach users.
const publicDir = path.join(__dirname, 'public');
const site = express.Router();
site.use(
  express.static(publicDir, {
    etag: true,
    setHeaders(res, filePath) {
      const name = path.basename(filePath);
      if (name === 'sw.js' || name === 'index.html' || name === 'manifest.webmanifest') {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (filePath.includes(`${path.sep}icons${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
      }
    }
  })
);

if (MOUNT) {
  // The app uses relative links, so the address must end with a slash.
  app.get(MOUNT, (req, res) => res.redirect(301, `${MOUNT}/`));
  app.get('/', (req, res) => res.redirect(302, `${MOUNT}/`));
}
app.use(MOUNT || '/', site);

app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

const server = app.listen(PORT, HOST, () => {
  console.log(`ExamWatch ${APP_VERSION} (${NODE_ENV}) listening on ${HOST}:${PORT}${MOUNT || '/'}`);
});

// Let PM2 and Docker stop the process cleanly.
function shutdown(signal) {
  console.log(`${signal} received, closing server`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
