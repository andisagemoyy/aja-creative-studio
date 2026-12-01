'use strict';
const fs = require('fs');
const path = require('path');

// Logger sederhana ke file. Menyamarkan pola yang mirip kunci API agar tidak pernah tertulis ke log.
const SECRET_PATTERNS = [/sk-ant-[A-Za-z0-9_\-]+/g, /xi-api-key\S*/gi, /\b[a-f0-9]{32,}\b/gi];

function redact(text) {
  let s = String(text);
  for (const re of SECRET_PATTERNS) s = s.replace(re, '[REDACTED]');
  return s;
}

class Logger {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `app-${new Date().toISOString().slice(0, 10)}.log`);
  }
  write(level, scope, msg, extra) {
    const line = `${new Date().toISOString()} [${level}] [${scope}] ${redact(msg)}${extra ? ' ' + redact(typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}\n`;
    try { fs.appendFileSync(this.file, line); } catch (_) { /* disk penuh: abaikan */ }
    if (process.env.AJA_DEBUG) process.stdout.write(line);
  }
  info(scope, msg, extra) { this.write('INFO', scope, msg, extra); }
  warn(scope, msg, extra) { this.write('WARN', scope, msg, extra); }
  error(scope, msg, extra) { this.write('ERROR', scope, msg, extra); }
}

module.exports = { Logger, redact };
