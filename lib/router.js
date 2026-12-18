'use strict';
const crypto = require('crypto');
const express = require('express');
const { handleMessage, getStartKeyword, STATUSES } = require('./flow');
const { extractMessages, verifySignature, sendText } = require('./whatsapp');

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function createWhatsAppRouter({ store, env = process.env, sender = sendText }) {
  const router = express.Router();
  const isProd = env.NODE_ENV === 'production';
  const salt = env.PHONE_HASH_SALT || 'examwatch-dev-salt';
  // Phone numbers are never stored. A one-way hash links a person's own chat messages together.
  const hashId = phone => crypto.createHmac('sha256', salt).update(String(phone)).digest('hex').slice(0, 24);

  // Meta calls this once when the webhook is set up.
  router.get('/webhook/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && env.WHATSAPP_VERIFY_TOKEN && safeEqual(token || '', env.WHATSAPP_VERIFY_TOKEN)) {
      return res.status(200).type('text/plain').send(String(challenge));
    }
    return res.sendStatus(403);
  });

  router.post(
    '/webhook/whatsapp',
    express.json({ limit: '100kb', verify: (req, res, buf) => { req.rawBody = buf; } }),
    async (req, res) => {
      const secret = env.WHATSAPP_APP_SECRET;
      if (secret) {
        if (!verifySignature(req.rawBody, req.get('x-hub-signature-256'), secret)) return res.sendStatus(401);
      } else if (isProd) {
        return res.sendStatus(503); // never accept unsigned traffic in production
      }
      const simulator = !isProd && req.get('x-simulator') === '1';
      const replies = [];

      for (const m of extractMessages(req.body)) {
        if (!m.id || store.hasSeen(m.id)) continue; // WhatsApp retries, so ignore repeats
        store.markSeen(m.id);
        const id = hashId(m.from);
        const out = handleMessage({
          text: m.type === 'text' ? m.text : null,
          session: store.getSession(id),
          lookup: ref => store.findReport(ref),
          limitReached: store.countRecent(id) >= 5,
          startKeyword: getStartKeyword(env)
        });
        if (out.report) store.addReport({ ...out.report, reporter: id });
        if (out.session) store.setSession(id, out.session);
        else store.clearSession(id);
        store.save();
        for (const text of out.replies) {
          if (simulator) replies.push(text);
          else await sender(m.from, text, env);
        }
      }
      return res.status(200).json(simulator ? { replies } : { ok: true });
    }
  );

  // Staff routes. They need the STAFF_API_KEY setting and never expose reporter details.
  function requireStaff(req, res, next) {
    const key = env.STAFF_API_KEY;
    if (!key || key.length < 16) return res.status(503).json({ error: 'Staff API is not enabled' });
    if (!safeEqual(req.get('x-api-key') || '', key)) return res.status(401).json({ error: 'Unauthorized' });
    res.set('Cache-Control', 'no-store');
    return next();
  }
  const publicReport = ({ reporter, ...publicFields }) => publicFields;

  router.get('/api/reports', requireStaff, (req, res) => {
    res.json({ statuses: STATUSES, reports: store.listReports().map(publicReport) });
  });

  router.patch('/api/reports/:ref', requireStaff, express.json({ limit: '10kb' }), (req, res) => {
    const report = store.findReport(String(req.params.ref).toUpperCase());
    if (!report) return res.status(404).json({ error: 'Report not found' });
    const status = req.body && req.body.status;
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status', allowed: STATUSES });
    const note = String((req.body && req.body.note) || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    const at = new Date().toISOString();
    report.status = status;
    report.note = note;
    report.updatedAt = at;
    report.history = [...(report.history || []), { status, at }];
    store.save();
    return res.json({ report: publicReport(report) });
  });

  return router;
}

module.exports = { createWhatsAppRouter };
