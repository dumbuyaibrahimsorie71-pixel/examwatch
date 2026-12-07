'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const NODE_ENV = process.env.NODE_ENV || 'development';
const APP_VERSION = process.env.APP_VERSION || 'dev';
const startedAt = new Date();

const app = express();
app.disable('x-powered-by');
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
app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    app: 'examwatch',
    version: APP_VERSION,
    env: NODE_ENV,
    startedAt: startedAt.toISOString(),
    uptimeSeconds: Math.round(process.uptime())
  });
});

// The service worker and the shell must always be revalidated so new releases reach users.
const publicDir = path.join(__dirname, 'public');
app.use(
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

app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

const server = app.listen(PORT, HOST, () => {
  console.log(`ExamWatch ${APP_VERSION} (${NODE_ENV}) listening on ${HOST}:${PORT}`);
});

// Let PM2 and Docker stop the process cleanly.
function shutdown(signal) {
  console.log(`${signal} received, closing server`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
