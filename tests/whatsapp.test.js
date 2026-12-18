'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const express = require('express');
const { handleMessage } = require('../lib/flow');
const { Store } = require('../lib/store');
const { createWhatsAppRouter } = require('../lib/router');
const { verifySignature } = require('../lib/whatsapp');

function payload(id, from, text) {
  return { entry: [{ changes: [{ value: { messages: [{ id, from, type: 'text', text: { body: text } }] } }] }] };
}

async function startApp(env) {
  const store = new Store(null);
  const app = express();
  app.use(createWhatsAppRouter({ store, env, sender: async () => true }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { store, server, base: `http://127.0.0.1:${server.address().port}` };
}

async function say(base, id, from, text) {
  const res = await fetch(`${base}/webhook/whatsapp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-simulator': '1' },
    body: JSON.stringify(payload(id, from, text))
  });
  return { status: res.status, body: await res.json() };
}

test('flow: a full conversation creates one report with a reference', () => {
  let session = null;
  const run = text => { const out = handleMessage({ text, session, makeRef: () => 'EW-TEST1' }); session = out.session; return out; };
  assert.match(run('hi').replies[0], /Which district/);
  run('Western Area');
  run('Hill Station Secondary');
  run('WASSCE Mathematics Paper 2');
  run('Tuesday 9am');
  run('A supervisor was reading answers aloud');
  assert.match(run('1').replies[0], /Reply YES/);
  const done = run('yes');
  assert.strictEqual(done.report.ref, 'EW-TEST1');
  assert.strictEqual(done.report.firstHand, true);
  assert.strictEqual(done.session, null);
});

test('flow: cancel stops a report, and bad answers are asked again', () => {
  let out = handleMessage({ text: 'hello', session: null });
  out = handleMessage({ text: 'cancel', session: out.session });
  assert.strictEqual(out.session, null);
  out = handleMessage({ text: 'hello', session: null });
  for (const t of ['a', 'b', 'c', 'd', 'e']) out = handleMessage({ text: t, session: out.session });
  out = handleMessage({ text: 'maybe', session: out.session });
  assert.match(out.replies[0], /reply 1 or 2/i);
});

test('flow: non-text messages get a polite reply and status checks work', () => {
  assert.match(handleMessage({ text: null, session: null }).replies[0], /text only/);
  const found = handleMessage({ text: 'status ew-abc12', session: null, lookup: ref => ({ ref, createdAt: '2026-12-17T10:00:00Z', status: 'Received' }) });
  assert.match(found.replies[0], /EW-ABC12 was received on 2026-12-17/);
  assert.match(handleMessage({ text: 'status ew-zzzzz', session: null }).replies[0], /could not find/);
});

test('flow: natural answers to the source question are understood', () => {
  const ask = answer => {
    let out = handleMessage({ text: 'hi', session: null });
    for (const x of ['a', 'b', 'c', 'd', 'e']) out = handleMessage({ text: x, session: out.session });
    return handleMessage({ text: answer, session: out.session, makeRef: () => 'EW-TEST2' });
  };
  const sawIt = out => out.session && out.session.step === 'confirm' && out.session.answers.firstHand;
  assert.strictEqual(sawIt(ask('yes i saw them')), true);
  assert.strictEqual(sawIt(ask('1')), true);
  assert.strictEqual(ask('I was told by a friend').session.answers.firstHand, false);
  assert.strictEqual(ask('I did not see it myself').session.answers.firstHand, false);
  assert.strictEqual(ask('2').session.answers.firstHand, false);
  assert.match(ask('maybe').replies[0], /reply 1 or 2/i);
});

test('signature check accepts the right secret and rejects the wrong one', () => {
  const raw = Buffer.from('{"a":1}');
  const good = 'sha256=' + crypto.createHmac('sha256', 's3cret').update(raw).digest('hex');
  assert.strictEqual(verifySignature(raw, good, 's3cret'), true);
  assert.strictEqual(verifySignature(raw, good, 'other'), false);
  assert.strictEqual(verifySignature(raw, 'sha256=abc', 's3cret'), false);
  assert.strictEqual(verifySignature(raw, undefined, 's3cret'), false);
});

test('webhook: verification handshake and unsigned traffic rules', async () => {
  const dev = await startApp({ WHATSAPP_VERIFY_TOKEN: 'verify-me' });
  const ok = await fetch(`${dev.base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
  assert.strictEqual(await ok.text(), '12345');
  const bad = await fetch(`${dev.base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`);
  assert.strictEqual(bad.status, 403);
  dev.server.close();

  const prod = await startApp({ NODE_ENV: 'production' });
  const res = await fetch(`${prod.base}/webhook/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload('x1', '1', 'hi')) });
  assert.strictEqual(res.status, 503);
  prod.server.close();

  const signed = await startApp({ WHATSAPP_APP_SECRET: 'abc' });
  const raw = JSON.stringify(payload('x2', '1', 'hi'));
  const sig = 'sha256=' + crypto.createHmac('sha256', 'abc').update(raw).digest('hex');
  const okSig = await fetch(`${signed.base}/webhook/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  assert.strictEqual(okSig.status, 200);
  const badSig = await fetch(`${signed.base}/webhook/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=00' }, body: raw });
  assert.strictEqual(badSig.status, 401);
  signed.server.close();
});

test('webhook: a chat becomes a stored report, repeats are ignored, phone is not stored', async () => {
  const { store, server, base } = await startApp({ STAFF_API_KEY: 'a-long-staff-key-123' });
  const phone = '23276111222';
  const lines = ['2220', 'Bo', 'Bo Government School', 'WASSCE English Paper 1', 'Monday', 'Phones were used in the hall', '2', 'yes'];
  let last;
  for (let i = 0; i < lines.length; i++) last = await say(base, `m${i}`, phone, lines[i]);
  assert.match(last.body.replies[0], /EW-[A-Z0-9]{5}/);
  const again = await say(base, 'm7', phone, 'yes'); // same message id sent twice
  assert.deepStrictEqual(again.body.replies, []);
  assert.strictEqual(store.listReports().length, 1);
  assert.ok(!JSON.stringify(store.data).includes(phone));

  const noKey = await fetch(`${base}/api/reports`);
  assert.strictEqual(noKey.status, 401);
  const withKey = await fetch(`${base}/api/reports`, { headers: { 'x-api-key': 'a-long-staff-key-123' } });
  const list = (await withKey.json()).reports;
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].district, 'Bo');
  assert.strictEqual(list[0].firstHand, false);
  assert.ok(!('reporter' in list[0]));
  server.close();
});

test('staff API stays switched off without a strong key', async () => {
  const { server, base } = await startApp({});
  const res = await fetch(`${base}/api/reports`);
  assert.strictEqual(res.status, 503);
  server.close();
});

test('staff can change a status, and the reporter sees it with STATUS', async () => {
  const { store, server, base } = await startApp({ STAFF_API_KEY: 'a-long-staff-key-123' });
  const phone = '23277333444';
  const lines = ['2220', 'Kenema', 'Kenema Secondary', 'WASSCE Biology Paper 1', 'Friday', 'Answers shared by text', '1', 'yes'];
  let last;
  for (let i = 0; i < lines.length; i++) last = await say(base, `s${i}`, phone, lines[i]);
  const ref = last.body.replies[0].match(/EW-[A-Z0-9]{5}/)[0];

  const headers = { 'content-type': 'application/json', 'x-api-key': 'a-long-staff-key-123' };
  const noKey = await fetch(`${base}/api/reports/${ref}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'Resolved' }) });
  assert.strictEqual(noKey.status, 401);
  const bad = await fetch(`${base}/api/reports/${ref}`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'Banana' }) });
  assert.strictEqual(bad.status, 400);
  const missing = await fetch(`${base}/api/reports/EW-AAAAA`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'Resolved' }) });
  assert.strictEqual(missing.status, 404);

  const ok = await fetch(`${base}/api/reports/${ref}`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'Under review', note: 'Invigilators have been contacted.' }) });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await ok.json()).report.status, 'Under review');
  assert.strictEqual(store.findReport(ref).history.length, 1);

  const check = await say(base, 's99', phone, `status ${ref}`);
  assert.match(check.body.replies[0], /Current status: Under review/);
  assert.match(check.body.replies[0], /Invigilators have been contacted/);

  const list = await (await fetch(`${base}/api/reports`, { headers })).json();
  assert.ok(list.statuses.includes('Resolved'));
  server.close();
});

test('start word: 2220 begins a report, other text gets a short menu', async () => {
  const { server, base } = await startApp({});
  const hello = await say(base, 'k1', '23278111000', 'hello');
  assert.match(hello.body.replies[0], /send 2220/i);
  assert.ok(!/Which district/.test(hello.body.replies[0]));
  const start = await say(base, 'k2', '23278111000', '2220');
  assert.match(start.body.replies[0], /Which district/);
  await say(base, 'k3', '23278111000', 'Bo');
  const again = await say(base, 'k4', '23278111000', '2220'); // typing it again starts fresh
  assert.match(again.body.replies[0], /Which district/);
  server.close();
});

test('start word can be changed or switched off', async () => {
  const custom = await startApp({ START_KEYWORD: 'REPORT' });
  assert.match((await say(custom.base, 'c1', '23278222000', '2220')).body.replies[0], /send REPORT/);
  assert.match((await say(custom.base, 'c2', '23278222000', 'report')).body.replies[0], /Which district/);
  custom.server.close();
  const off = await startApp({ START_KEYWORD: '' });
  assert.match((await say(off.base, 'o1', '23278333000', 'hi')).body.replies[0], /Which district/);
  off.server.close();
});
