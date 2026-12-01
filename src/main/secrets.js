'use strict';
const fs = require('fs');
const path = require('path');

// Kredensial (API key Anthropic opsional) dienkripsi dengan Electron safeStorage,
// yang di Windows memakai DPAPI (terikat ke akun Windows pengguna). Tidak pernah disimpan plaintext.
class SecretStore {
  constructor(dir, safeStorage) { this.file = path.join(dir, 'secrets.bin'); this.safe = safeStorage; }
  available() { return this.safe.isEncryptionAvailable(); }
  _readAll() {
    try { return JSON.parse(this.safe.decryptString(fs.readFileSync(this.file))); } catch (_) { return {}; }
  }
  _writeAll(obj) {
    if (!this.available()) throw new Error('Penyimpanan aman Windows tidak tersedia.');
    fs.writeFileSync(this.file, this.safe.encryptString(JSON.stringify(obj)));
  }
  get(name) { return this._readAll()[name] || null; }
  has(name) { return !!this.get(name); }
  set(name, value) { const all = this._readAll(); if (value) all[name] = value; else delete all[name]; this._writeAll(all); }
}

module.exports = { SecretStore };
