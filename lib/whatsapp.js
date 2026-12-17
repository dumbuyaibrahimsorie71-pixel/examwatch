'use strict';
// Helpers for the WhatsApp Business Cloud API: reading webhook payloads, checking their
// signature, and sending replies.
const crypto = require('crypto');

function extractMessages(body) {
  const out = [];
  for (const entry of (body && body.entry) || []) {
    for (const change of entry.changes || []) {
      for (const m of (change.value && change.value.messages) || []) {
        out.push({ id: m.id, from: m.from, type: m.type, text: m.text ? m.text.body : null });
      }
    }
  }
  return out;
}

function verifySignature(rawBody, header, secret) {
  if (!rawBody || !header || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const given = header.slice(7);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

async function sendText(to, text, env = process.env, fetchImpl = fetch, log = console) {
  const token = env.WHATSAPP_TOKEN;
  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) {
    log.log(`[whatsapp dev] reply not sent, no API credentials set:\n${text}`);
    return false;
  }
  const version = env.WHATSAPP_API_VERSION || 'v21.0';
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text } })
    });
    if (!res.ok) log.error(`[whatsapp] send failed with status ${res.status}`);
    return res.ok;
  } catch (err) {
    log.error(`[whatsapp] send error: ${err.message}`);
    return false;
  }
}

module.exports = { extractMessages, verifySignature, sendText };
