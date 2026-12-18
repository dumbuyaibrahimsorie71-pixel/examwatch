'use strict';
// The conversation the bot has with a reporter. Pure functions: text in, replies out.
const crypto = require('crypto');

const STEPS = [
  { key: 'district', max: 100, ask: 'Which district or community did this happen in?' },
  { key: 'centre', max: 150, ask: 'What is the name of the exam centre, or a landmark close to it?' },
  { key: 'exam', max: 120, ask: 'Which examination and paper was it? For example: WASSCE Mathematics Paper 2.' },
  { key: 'when', max: 100, ask: 'When did it happen? Give the date and time if you know them.' },
  { key: 'what', max: 900, ask: 'Please describe what you saw or heard. Do not include candidate names or exam questions.' },
  { key: 'source', max: 40, ask: 'Did you see it yourself, or were you told about it? Reply 1 if you saw it, or 2 if you were told. You can also answer in your own words.' }
];

const INTRO =
  'Welcome to ExamWatch. You can report suspected exam malpractice here. This is not an emergency service. ' +
  'If anyone is in danger, contact the police or emergency services first.\n\n' +
  'I will ask a few short questions. ExamWatch does not store your phone number with your report. ' +
  'Send CANCEL at any time to stop.\n\n';

const HELP =
  'ExamWatch commands:\n' +
  'Send the start word (2220 unless your team changed it) to begin a report.\n' +
  'CANCEL stops the report you are making.\n' +
  'STATUS EW-ABC12 checks a report you already sent (use your own reference).';

const STATUSES = ['Received', 'Under review', 'Escalated', 'Resolved', 'Closed'];

const REF_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0, O, 1, I or L
const SESSION_LIFETIME = 24 * 60 * 60 * 1000;

function getStartKeyword(env = process.env) {
  // The word a reporter sends to begin. Set START_KEYWORD to empty to let any message begin.
  return env.START_KEYWORD === undefined ? '2220' : String(env.START_KEYWORD).trim();
}

function menu(keyword) {
  return (
    `Welcome to ExamWatch. To report suspected exam malpractice, send ${keyword}.\n` +
    'To check a report you already sent, send STATUS followed by your reference, for example STATUS EW-ABC12.\n' +
    'Send HELP for more. This is not an emergency service.'
  );
}

function newRef() {
  let s = '';
  for (let i = 0; i < 5; i++) s += REF_CHARS[crypto.randomInt(REF_CHARS.length)];
  return `EW-${s}`;
}

function clean(text, max) {
  return String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function parseSource(text) {
  const t = text.toLowerCase();
  if (/(not|n't|never)\s+(see|saw|seen)\b/.test(t) || /^(2|no|n)\b/.test(t)) return false;
  if (/^(1|yes|y)\b/.test(t) || /\b(saw|seen|see|myself|witness|watched|first.?hand)\b/.test(t)) return true;
  if (/\b(told|heard from|someone|reported to me|rumou?r|second.?hand)\b/.test(t)) return false;
  return null;
}

function summary(a) {
  return (
    'Please check your report:\n' +
    `District: ${a.district}\nCentre: ${a.centre}\nExam: ${a.exam}\nWhen: ${a.when}\n` +
    `What happened: ${a.what}\n` +
    `Source: ${a.firstHand ? 'I saw it myself' : 'I was told'}\n\n` +
    'Reply YES to send it, or NO to cancel.'
  );
}

function handleMessage({ text, session, lookup = () => null, limitReached = false, makeRef = newRef, now = Date.now(), startKeyword = '' }) {
  if (text === null || text === undefined) {
    return { session, replies: ['Please reply with text only for now.'], report: null };
  }
  const raw = clean(text, 900);
  const lower = raw.toLowerCase();

  if (lower === 'cancel') {
    return { session: null, replies: ['Your report has been cancelled. Send any message to start again.'], report: null };
  }
  if (lower === 'help') return { session, replies: [HELP], report: null };

  if (lower.startsWith('status')) {
    const m = lower.match(/^status\s+(ew-[a-z0-9]{5})$/);
    if (!m) return { session, replies: ['Send STATUS followed by your reference, for example STATUS EW-ABC12.'], report: null };
    const found = lookup(m[1].toUpperCase());
    let reply = 'I could not find that reference. Please check the code and try again.';
    if (found) {
      reply = `Report ${found.ref} was received on ${found.createdAt.slice(0, 10)}. Current status: ${found.status}.`;
      if (found.updatedAt) reply += ` Last updated ${found.updatedAt.slice(0, 10)}.`;
      if (found.note) reply += `\nMessage from the review team: ${found.note}`;
    }
    return { session, replies: [reply], report: null };
  }

  const kw = String(startKeyword || '').trim().toLowerCase();
  const startsNow = kw !== '' && lower === kw;
  const expired = session && now - (session.updatedAt || 0) > SESSION_LIFETIME;
  if (startsNow || !session || expired) {
    if (!startsNow && kw !== '') return { session: null, replies: [menu(startKeyword)], report: null };
    if (limitReached) {
      return { session: null, replies: ['You have reached the limit of reports for today. Please try again tomorrow.'], report: null };
    }
    return { session: { step: 0, answers: {}, updatedAt: now }, replies: [INTRO + STEPS[0].ask], report: null };
  }

  if (session.step === 'confirm') {
    if (/^(yes|y|ok|okay|send|confirm)\b/.test(lower)) {
      const a = session.answers;
      const report = {
        ref: makeRef(),
        createdAt: new Date(now).toISOString(),
        district: a.district, centre: a.centre, exam: a.exam, when: a.when, what: a.what,
        firstHand: a.firstHand,
        status: 'Received',
        channel: 'whatsapp'
      };
      return {
        session: null,
        report,
        replies: [`Thank you. Your report has been received. Your reference is ${report.ref}. Keep it safe. Send STATUS ${report.ref} at any time to check progress.`]
      };
    }
    if (/^(no|n|stop)\b/.test(lower)) {
      return { session: null, replies: ['Your report has been cancelled. Send any message to start again.'], report: null };
    }
    return { session: { ...session, updatedAt: now }, replies: ['Please reply YES to send the report, or NO to cancel.'], report: null };
  }

  const step = STEPS[session.step];
  const value = clean(raw, step.max);
  if (!value) {
    return { session: { ...session, updatedAt: now }, replies: [`I did not get that. ${step.ask}`], report: null };
  }
  const answers = { ...session.answers };
  if (step.key === 'source') {
    const firstHand = parseSource(value);
    if (firstHand === null) {
      return { session: { ...session, updatedAt: now }, replies: [`Please reply 1 or 2. ${step.ask}`], report: null };
    }
    answers.firstHand = firstHand;
  } else {
    answers[step.key] = value;
  }
  const next = session.step + 1;
  if (next >= STEPS.length) {
    return { session: { step: 'confirm', answers, updatedAt: now }, replies: [summary(answers)], report: null };
  }
  return { session: { step: next, answers, updatedAt: now }, replies: [STEPS[next].ask], report: null };
}

module.exports = { handleMessage, newRef, getStartKeyword, STEPS, STATUSES };
