'use strict';
// Uji alur penuh ALEX -> Claude (CLI PALSU) -> AXEL/REX (Playwright + Chrome headless) -> VERA -> MILO
// terhadap MOCK mesin animasi lokal. Membuktikan logika aplikasi, BUKAN integrasi dengan website asli.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { Store } = require('../src/core/db');
const { mergeSettings } = require('../src/core/settings');
const { ClaudeService } = require('../src/ai/claudeService');
const { EngineOperator } = require('../src/automation/engineOperator');
const { EmployeeBoard } = require('../src/queue/employees');
const { Alex } = require('../src/queue/alex');
const { tmpDir, startMockServer, silentLogger } = require('./helpers');

const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
let mock;
test.before(async () => { mock = await startMockServer(); });
test.after(() => mock.server.close());

function setup(overrides = {}) {
  const dir = tmpDir('e2e');
  const store = new Store(path.join(dir, 'db.sqlite'));
  let settings = mergeSettings({ outputDir: path.join(dir, 'out'), engineUrl: mock.url + '?voice=1', browserMode: 'background', browserChannel: 'chrome', minFreeDiskMb: 10, durationSec: 45, ...overrides });
  const getSettings = () => settings;
  const claude = new ClaudeService({ store, logger: silentLogger, getSettings, getApiKey: async () => null, cliCommand: { cmd: process.execPath, prefixArgs: [FAKE] } });
  const engine = new EngineOperator({ logger: silentLogger, getSettings, profileDir: path.join(dir, 'profile') });
  const board = new EmployeeBoard(store);
  const power = { n: 0, acquire() { this.n++; this.on = true; }, release() { this.on = false; } };
  const alex = new Alex({ store, logger: silentLogger, claude, engine, board, getSettings, power });
  const counter = path.join(dir, 'calls');
  process.env.FAKE_CLAUDE_COUNTER = counter;
  const employeeLog = [];
  board.on('change', (snap) => employeeLog.push(snap.filter((e) => e.status !== 'standby').map((e) => e.id + ':' + e.status).join(',')));
  return { dir, store, alex, board, engine, power, counter, employeeLog, set: (o) => (settings = mergeSettings({ ...settings, ...o })) };
}
const idle = (alex) => new Promise((r) => alex.once('idle', r));
const calls = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').length : 0);

test('1 video end-to-end: satu panggilan AI, file tersimpan lengkap, karyawan kembali standby', { timeout: 120000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t = setup({ target: 1, composition: { galau: 1 } });
  const done = idle(t.alex);
  const r = await t.alex.start();
  assert.ok(r.ok, r.error);
  const again = await t.alex.start();
  assert.ok(!again.ok, 'KERJA SEKARANG kedua harus ditolak saat produksi berjalan');
  await done;
  const vids = t.store.videosBySession(r.sessionId);
  assert.strictEqual(vids.length, 1);
  const v = vids[0];
  assert.strictEqual(v.status, 'Completed', v.error);
  for (const f of ['video.mp4', 'script.txt', 'caption.txt', 'metadata.json', 'thumbnail.jpg', 'production-log.txt']) assert.ok(fs.existsSync(path.join(v.folder, f)), f);
  assert.match(v.folder, /Productions[\\/]\d{4}-\d{2}-\d{2}[\\/]Video-001$/);
  const meta = JSON.parse(fs.readFileSync(path.join(v.folder, 'metadata.json')));
  assert.strictEqual(meta.qc.ok, true); assert.strictEqual(meta.narrator.source, 'eleven');
  assert.ok(!fs.readFileSync(path.join(v.folder, 'script.txt'), 'utf8').includes('Kota malam berhujan'), 'arahan visual tidak boleh masuk naskah');
  assert.strictEqual(calls(t.counter), 1, 'hanya 1 panggilan Claude per sesi');
  assert.strictEqual(t.store.getSession(r.sessionId).status, 'completed');
  assert.ok(t.board.snapshot().every((e) => e.status === 'standby'));
  assert.ok(t.employeeLog.some((s) => s.includes('axel:working')) && t.employeeLog.some((s) => s.includes('rex:working')) && t.employeeLog.some((s) => s.includes('vera:working')));
  assert.strictEqual(t.power.on, false, 'pencegah sleep dilepas setelah selesai');
  t.store.close();
});

test('5 video berurutan (komposisi default) dengan satu batch AI', { timeout: 300000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t = setup();
  const done = idle(t.alex);
  const r = await t.alex.start();
  assert.ok(r.ok, r.error);
  await done;
  const vids = t.store.videosBySession(r.sessionId);
  assert.deepStrictEqual(vids.map((v) => v.category), ['galau', 'galau', 'motivasi', 'horor', 'realita']);
  assert.ok(vids.every((v) => v.status === 'Completed'), vids.map((v) => v.status + ':' + v.error).join(' | '));
  assert.strictEqual(new Set(vids.map((v) => v.folder)).size, 5);
  assert.strictEqual(calls(t.counter), 1);
  const s = t.store.getSession(r.sessionId);
  assert.strictEqual(s.report.completed, 5);
  t.store.close();
});

test('ANDISA belum terhubung: tidak menekan Produksi, video gagal, produksi dijeda', { timeout: 120000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t = setup({ target: 2, composition: { galau: 2 }, engineUrl: mock.url + '?voice=0' });
  const done = idle(t.alex);
  const r = await t.alex.start();
  await done;
  const vids = t.store.videosBySession(r.sessionId);
  assert.strictEqual(vids[0].status, 'Ready', 'video tidak digagalkan karena masalah pengaturan'); assert.match(vids[0].error, /ANDISA/);
  assert.ok(!vids[0].engine_submitted_at, 'naskah tidak boleh dikirim');
  assert.strictEqual(vids[1].status, 'Ready', 'video berikutnya menunggu, tidak dipaksa');
  assert.strictEqual(t.store.getSession(r.sessionId).status, 'paused');
  // LANJUTKAN berulang saat ANDISA masih belum terhubung tidak boleh menggagalkan video
  let d2 = idle(t.alex); await t.alex.continueSession(r.sessionId); await d2;
  assert.ok(t.store.videosBySession(r.sessionId).every((v) => v.status === 'Ready'));
  // setelah ANDISA terhubung -> LANJUTKAN memproduksi semuanya tanpa panggilan Claude baru
  t.set({ engineUrl: mock.url + '?voice=1' });
  d2 = idle(t.alex); await t.alex.continueSession(r.sessionId); await d2;
  assert.ok(t.store.videosBySession(r.sessionId).every((v) => v.status === 'Completed'));
  assert.strictEqual(calls(t.counter), 1);
  t.store.close();
});

test('Kuota Claude habis: progres tersimpan, tidak ada fallback ke API, bisa dilanjutkan', { timeout: 120000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'quota';
  const t = setup({ target: 2, composition: { motivasi: 2 } });
  let notified = null; t.alex.on('notify', (n) => (notified = n));
  let done = idle(t.alex);
  const r = await t.alex.start();
  await done;
  assert.strictEqual(t.store.getSession(r.sessionId).status, 'quota_exhausted');
  assert.ok(t.store.videosBySession(r.sessionId).every((v) => v.status === 'Pending'));
  assert.ok(notified && /Kuota/.test(notified.title));
  const usage = t.store.aiUsageSummary();
  assert.ok(usage.byProvider.every((p) => p.provider === 'claude-cli'));
  // kuota pulih -> LANJUTKAN
  process.env.FAKE_CLAUDE_MODE = 'ok';
  done = idle(t.alex);
  const c = await t.alex.continueSession(r.sessionId);
  assert.ok(c.ok, c.error);
  await done;
  assert.ok(t.store.videosBySession(r.sessionId).every((v) => v.status === 'Completed'));
  t.store.close();
});

test('Validasi gagal di slot 1 -> satu retry hanya untuk slot itu; batas panggilan AI per sesi ditegakkan', { timeout: 200000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'bad-first';
  const t = setup({ target: 2, composition: { galau: 2 } });
  const done = idle(t.alex);
  const r = await t.alex.start();
  await done;
  assert.strictEqual(calls(t.counter), 2);
  assert.ok(t.store.videosBySession(r.sessionId).every((v) => v.status === 'Completed'));
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t2 = setup({ target: 1, composition: { galau: 1 }, maxAiCallsPerSession: 0 });
  t2.set({ maxAiCallsPerSession: 1 });
  t2.alex.claude.sessionCalls.set(1, 1); // simulasi batas sudah terpakai
  const d2 = idle(t2.alex);
  const r2 = await t2.alex.start();
  await d2;
  assert.strictEqual(t2.store.getSession(r2.sessionId).status, 'quota_exhausted');
  assert.strictEqual(calls(t2.counter), 0, 'tidak ada panggilan setelah batas');
  t.store.close(); t2.store.close();
});

test('STOP saat render: video Interrupted + butuh konfirmasi; retry tanpa konfirmasi ditolak', { timeout: 120000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t = setup({ target: 1, composition: { horor: 1 } });
  const done = idle(t.alex);
  const r = await t.alex.start();
  await new Promise((res) => { const iv = setInterval(() => { const v = t.store.videosBySession(r.sessionId)[0]; if (v && v.status === 'Rendering') { clearInterval(iv); res(); } }, 50); });
  await t.alex.stop();
  await done;
  const v = t.store.videosBySession(r.sessionId)[0];
  assert.strictEqual(v.status, 'Interrupted'); assert.strictEqual(v.needs_confirmation, true);
  const retry = await t.alex.retryFailed({});
  assert.ok(!retry.ok && retry.needsConfirmation);
  const d2 = idle(t.alex);
  const retry2 = await t.alex.retryFailed({ confirmPaid: true });
  assert.ok(retry2.ok, retry2.error);
  await d2;
  assert.strictEqual(t.store.getVideo(v.id).status, 'Completed');
  t.store.close();
});

test('Mesin melaporkan error produksi -> Failed, tombol Produksi hanya diklik sekali', { timeout: 120000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t = setup({ target: 1, composition: { galau: 1 }, engineUrl: mock.url + '?voice=1&fail=produce' });
  const done = idle(t.alex);
  const r = await t.alex.start();
  await done;
  const v = t.store.videosBySession(r.sessionId)[0];
  assert.strictEqual(v.status, 'Failed'); assert.match(v.error, /produksi gagal/i); assert.strictEqual(v.needs_confirmation, true);
  assert.strictEqual(v.attempts, 1, 'tidak ada auto-retry setelah submit');
  t.store.close();
});

test('VERA menolak hasil tanpa audio -> Failed, file disimpan untuk diperiksa', { timeout: 120000 }, async () => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t = setup({ target: 1, composition: { galau: 1 }, engineUrl: mock.url + '?voice=1&file=/noaudio.mp4' });
  const done = idle(t.alex);
  const r = await t.alex.start();
  await done;
  const v = t.store.videosBySession(r.sessionId)[0];
  assert.strictEqual(v.status, 'Failed'); assert.match(v.error, /audio/);
  assert.ok(fs.existsSync(v.file_path));
  t.store.close();
});

test('Rapat: instruksi CEO diterjemahkan jadi konfigurasi tervalidasi', async () => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  const t = setup();
  const r = await t.alex.meeting('Hari ini saya ingin lima video tentang laki-laki yang kehilangan arah hidup. Jangan horor.');
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.result.target, 5); assert.deepStrictEqual(r.result.composition, { laki_laki: 3, motivasi: 2 });
  assert.deepStrictEqual(r.result.excluded_categories, ['horor']);
  t.store.close();
});
