'use strict';
// Small JSON-file store for the WhatsApp bot. No native modules, so it installs anywhere.
// Pass null as the folder to keep everything in memory (used by the tests).
const fs = require('fs');
const path = require('path');

const DAY = 24 * 60 * 60 * 1000;

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = dir ? path.join(dir, 'store.json') : null;
    this.data = { sessions: {}, reports: [], seen: [] };
    this.load();
  }

  load() {
    if (!this.file) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = Object.assign({ sessions: {}, reports: [], seen: [] }, saved);
    } catch {
      /* first run, nothing saved yet */
    }
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file); // write then swap, so a crash never leaves half a file
  }

  getSession(id) { return this.data.sessions[id] || null; }
  setSession(id, session) { this.data.sessions[id] = session; }
  clearSession(id) { delete this.data.sessions[id]; }

  hasSeen(messageId) { return this.data.seen.includes(messageId); }
  markSeen(messageId) {
    this.data.seen.push(messageId);
    if (this.data.seen.length > 500) this.data.seen.splice(0, this.data.seen.length - 500);
  }

  addReport(report) { this.data.reports.push(report); }
  listReports() { return this.data.reports.slice().reverse(); }
  findReport(ref) { return this.data.reports.find(r => r.ref === ref) || null; }
  countRecent(reporter, now = Date.now()) {
    return this.data.reports.filter(r => r.reporter === reporter && now - Date.parse(r.createdAt) < DAY).length;
  }
}

module.exports = { Store };
