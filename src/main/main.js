'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, Notification, nativeImage, safeStorage, powerSaveBlocker, protocol, net, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Store } = require('../core/db');
const { Logger } = require('../core/logger');
const { mergeSettings, sanitizeSettingsPatch } = require('../core/settings');
const { resources, checkInternet } = require('../core/system');
const { EMPLOYEES, CATEGORIES, ENGINE_OPTIONS, DEFAULT_COMPOSITION } = require('../core/constants');
const { ClaudeService } = require('../ai/claudeService');
const { EngineOperator } = require('../automation/engineOperator');
const { EmployeeBoard } = require('../queue/employees');
const { Alex } = require('../queue/alex');
const { ffmpegAvailable } = require('../qc/vera');
const { SecretStore } = require('./secrets');
const { PowerGuard } = require('./power');

// Satu instance saja (mencegah dua aplikasi memproduksi bersamaan).
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

protocol.registerSchemesAsPrivileged([{ scheme: 'aja-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

if (process.env.AJA_USER_DATA) app.setPath('userData', process.env.AJA_USER_DATA); // khusus pengujian
const userData = app.getPath('userData'); // database tetap di sini saat update/uninstall (deleteAppDataOnUninstall=false)
const logger = new Logger(path.join(userData, 'logs'));
let store;
try {
  store = new Store(path.join(userData, 'aja-studio.db'));
  if (!store.integrityOk()) logger.error('db', 'quick_check SQLite tidak ok');
} catch (e) {
  // Recovery database: simpan salinan file rusak lalu buat database baru agar aplikasi tetap bisa dibuka.
  logger.error('db', 'Database gagal dibuka: ' + e.message);
  const f = path.join(userData, 'aja-studio.db');
  try { fs.renameSync(f, f + '.corrupt-' + Date.now()); } catch (_) { /* tidak ada */ }
  store = new Store(f);
}

let settingsCache = mergeSettings(store.getSetting('settings', null));
const getSettings = () => settingsCache;
const secrets = new SecretStore(userData, safeStorage);
const claude = new ClaudeService({ store, logger, getSettings, getApiKey: async () => secrets.get('anthropicApiKey') });
const engine = new EngineOperator({ logger, getSettings, profileDir: path.join(userData, 'browser-profile') });
const board = new EmployeeBoard(store);
const power = new PowerGuard(powerSaveBlocker, getSettings, logger);
const alex = new Alex({ store, logger, claude, engine, board, getSettings, power });

let win = null, tray = null, recovered = [];

function send(event, data) { if (win && !win.isDestroyed()) win.webContents.send('evt:' + event, data); }

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700, show: false,
    title: 'AJA Creative Studio', backgroundColor: '#0f1218',
    icon: path.join(__dirname, '../renderer/assets/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  win.once('ready-to-show', () => {
    win.show();
    // Mode smoke test: ambil screenshot lalu keluar (dipakai CI/pengujian, tidak aktif saat dipakai normal).
    if (process.env.AJA_SMOKE_SHOTS_DIR) {
      // Mode demo pengujian: tekan KERJA SEKARANG lewat UI, ambil screenshot berkala sampai karyawan kembali standby.
      const dir = process.env.AJA_SMOKE_SHOTS_DIR; let n = 0;
      const shot = async (tag) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(dir, `${String(n++).padStart(3, '0')}-${tag}.png`), img.toPNG()); };
      setTimeout(async () => {
        await win.webContents.executeJavaScript(`(document.getElementById('suDone')||{click(){}}).click(); document.getElementById('workBtnOffice').click();`);
        const iv = setInterval(() => shot('run').catch(() => {}), Number(process.env.AJA_SMOKE_INTERVAL || 2500));
        alex.once('idle', async () => {
          clearInterval(iv);
          await new Promise((r) => setTimeout(r, 1500)); await shot('idle-office');
          for (const pg of ['dashboard', 'library', 'credit', 'logs']) { await win.webContents.executeJavaScript(`document.querySelector('[data-page="${pg}"]').click()`); await new Promise((r) => setTimeout(r, 1500)); await shot(pg); }
          await win.webContents.executeJavaScript(`document.querySelector('.lib-item') && (document.querySelector('[data-page="library"]').click(), setTimeout(()=>document.querySelector('.lib-item').click(), 600))`);
          await new Promise((r) => setTimeout(r, 2500)); await shot('library-detail');
          app.isQuitting = true; app.exit(0);
        });
      }, 2500);
    }
    if (process.env.AJA_SMOKE_SCREENSHOT) {
      setTimeout(async () => {
        await win.webContents.executeJavaScript(`(document.getElementById('suDone')||{click(){}}).click(); ${process.env.AJA_SMOKE_PAGE ? `document.querySelector('[data-page="${process.env.AJA_SMOKE_PAGE}"]').click()` : ''}`);
        await new Promise((r) => setTimeout(r, 1500));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.AJA_SMOKE_SCREENSHOT, img.toPNG());
        app.isQuitting = true; app.exit(0);
      }, 2500);
    }
  });
  // Halaman eksternal tidak boleh dibuka di dalam aplikasi.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (alex.running && !app.isQuitting) { e.preventDefault(); win.hide(); notify('AJA Creative Studio tetap bekerja', 'Produksi berjalan di system tray.'); }
  });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '../renderer/assets/icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('AJA Creative Studio');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Buka AJA Creative Studio', click: () => { win.show(); win.focus(); } },
    { label: alex.running ? 'Produksi berjalan…' : 'Standby', enabled: false },
    { type: 'separator' },
    { label: 'Keluar', click: async () => { if (alex.running) { const r = await dialog.showMessageBox({ type: 'warning', buttons: ['Batal', 'Hentikan & keluar'], message: 'Produksi sedang berjalan. Hentikan dan keluar?' }); if (r.response !== 1) return; await alex.stop(); } app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu());
  tray.on('click', () => { win.show(); win.focus(); });
  alex.on('status', () => tray && tray.setContextMenu(menu()));
}

function notify(title, body) {
  if (Notification.isSupported()) new Notification({ title, body, silent: !getSettings().notificationSound }).show();
  send('notify', { title, body });
}

// ---------- validasi IPC ----------
const str = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '');
const isVideoId = (v) => typeof v === 'string' && /^vid_[a-z0-9_]{4,40}$/.test(v);
function insideOutput(p) {
  const root = path.resolve(getSettings().outputDir);
  const abs = path.resolve(p);
  return abs === root || abs.startsWith(root + path.sep);
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    if (!win || event.sender !== win.webContents) throw new Error('Pengirim IPC tidak dikenal');
    try { return await fn(payload || {}); } catch (e) { logger.error('ipc', `${channel}: ${e.message}`); return { ok: false, error: e.message }; }
  });
}

function registerIpc() {
  handle('app:info', () => ({ version: app.getVersion(), name: 'AJA Creative Studio', employees: EMPLOYEES, categories: CATEGORIES, engineOptions: ENGINE_OPTIONS, defaultComposition: DEFAULT_COMPOSITION, recovered, platform: process.platform }));
  handle('state:get', () => ({ ...alex.status(), employees: board.snapshot(), power: power.active() }));
  handle('settings:get', () => ({ ...getSettings(), hasApiKey: secrets.has('anthropicApiKey') }));
  handle('settings:set', (p) => {
    const patch = sanitizeSettingsPatch(p);
    if (patch.outputDir && !path.isAbsolute(patch.outputDir)) delete patch.outputDir;
    settingsCache = mergeSettings({ ...getSettings(), ...patch });
    store.setSetting('settings', settingsCache);
    return { ok: true, settings: settingsCache };
  });
  handle('production:start', (p) => alex.start({ forceNew: !!p.forceNew }));
  handle('production:continue', (p) => alex.continueSession(Number(p.sessionId)));
  handle('production:pause', () => alex.pause());
  handle('production:stop', () => alex.stop());
  handle('production:retry', (p) => alex.retryFailed({ videoIds: Array.isArray(p.videoIds) ? p.videoIds.filter(isVideoId) : undefined, confirmPaid: p.confirmPaid === true }));
  handle('meeting:run', (p) => alex.meeting(str(p.instruction, 2000)));
  handle('meeting:list', () => store.meetings(30));
  handle('meeting:apply', (p) => {
    const m = store.meetings(100).find((x) => x.id === Number(p.id));
    if (!m || !m.result || m.result.error) return { ok: false, error: 'Hasil rapat tidak ditemukan.' };
    const r = m.result;
    const patch = sanitizeSettingsPatch({ target: r.target, composition: r.composition, creativeDirection: r.creative_direction, customTheme: r.custom_theme, ...(r.narrator_tone ? { narratorTone: r.narrator_tone } : {}), ...(r.duration_sec ? { durationSec: r.duration_sec } : {}) });
    settingsCache = mergeSettings({ ...getSettings(), ...patch });
    store.setSetting('settings', settingsCache);
    store.markMeetingApplied(m.id);
    return { ok: true, settings: settingsCache };
  });
  handle('library:list', (p) => store.listVideos({ status: str(p.status, 30) || undefined, category: str(p.category, 30) || undefined, q: str(p.q, 200) || undefined }));
  handle('library:delete', async (p) => {
    if (!isVideoId(p.id)) return { ok: false, error: 'ID tidak valid' };
    const v = store.getVideo(p.id); if (!v) return { ok: false, error: 'Video tidak ditemukan' };
    if (alex.running && alex.currentVideoId === v.id) return { ok: false, error: 'Video sedang diproduksi.' };
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Batal', 'Hapus'], defaultId: 0, cancelId: 0, message: `Hapus "${v.title || v.id}"?`, detail: v.folder ? 'Folder hasil produksi akan dipindahkan ke Recycle Bin.' : 'Data akan dihapus dari daftar.' });
    if (r.response !== 1) return { ok: false, cancelled: true };
    if (v.folder && insideOutput(v.folder) && fs.existsSync(v.folder)) await shell.trashItem(v.folder);
    store.deleteVideo(v.id);
    return { ok: true };
  });
  handle('library:openFolder', (p) => {
    const v = isVideoId(p.id) ? store.getVideo(p.id) : null;
    if (v && v.file_path && fs.existsSync(v.file_path)) { shell.showItemInFolder(v.file_path); return { ok: true }; }
    if (v && v.folder && fs.existsSync(v.folder)) { shell.openPath(v.folder); return { ok: true }; }
    return { ok: false, error: 'File tidak ditemukan.' };
  });
  handle('setup:openFolderRoot', () => { const d = path.join(getSettings().outputDir, 'Productions'); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); return { ok: true }; });
  handle('library:export', async (p) => {
    const v = isVideoId(p.id) ? store.getVideo(p.id) : null;
    if (!v || !v.file_path || !fs.existsSync(v.file_path)) return { ok: false, error: 'File tidak ditemukan.' };
    const r = await dialog.showSaveDialog(win, { defaultPath: (v.title || 'video').replace(/[\\/:*?"<>|]+/g, '').slice(0, 80) + '.mp4', filters: [{ name: 'Video MP4', extensions: ['mp4'] }] });
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    fs.copyFileSync(v.file_path, r.filePath);
    return { ok: true, path: r.filePath };
  });
  handle('library:copy', (p) => { clipboard.writeText(str(p.text, 5000)); return { ok: true }; });
  handle('library:media', (p) => {
    const v = isVideoId(p.id) ? store.getVideo(p.id) : null;
    if (!v || !v.folder) return { ok: false };
    const thumb = path.join(v.folder, 'thumbnail.jpg');
    return { ok: true, video: v.file_path && fs.existsSync(v.file_path) ? 'aja-media://file/' + encodeURIComponent(v.file_path) : null, thumb: fs.existsSync(thumb) ? 'aja-media://file/' + encodeURIComponent(thumb) : null };
  });
  handle('ai:usage', () => ({ ...store.aiUsageSummary(), provider: getSettings().aiProvider, limits: { maxAiCallsPerSession: getSettings().maxAiCallsPerSession, apiBudgetUsdPerSession: getSettings().apiBudgetUsdPerSession } }));
  handle('activity:list', (p) => store.activity({ employee: str(p.employee, 20) || undefined, limit: Math.min(500, Number(p.limit) || 100) }));
  handle('employee:detail', (p) => {
    const id = str(p.id, 20);
    const emp = board.snapshot().find((e) => e.id === id);
    if (!emp) return { ok: false };
    const calls = emp.usesAI ? store.aiUsageSummary().byProvider : null;
    return { ok: true, employee: emp, history: store.activity({ employee: id, limit: 40 }), aiUsage: calls };
  });
  // ---------- first run setup ----------
  handle('setup:check', async () => {
    const [internet, cli, ff] = await Promise.all([checkInternet(), claude.checkCli(), ffmpegAvailable()]);
    return { internet, claudeCli: cli, ffmpeg: ff, safeStorage: secrets.available(), outputDir: getSettings().outputDir, hasApiKey: secrets.has('anthropicApiKey') };
  });
  handle('setup:openEngine', async () => { if (alex.running) return { ok: false, error: 'Tunggu produksi selesai.' }; await engine.openForManualSetup(); return { ok: true }; });
  handle('setup:checkVoice', async () => {
    if (alex.running) return { ok: false, error: 'Tunggu produksi selesai.' };
    try {
      if (!engine.page) await engine.loadEngine();
      const v = await engine.checkVoice();
      return { ok: true, voice: v, andisa: v.hasKey && !!v.voiceId && /andisa/i.test(v.voiceName) };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  handle('setup:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: getSettings().outputDir });
    if (r.canceled || !r.filePaths[0]) return { ok: false, cancelled: true };
    settingsCache = mergeSettings({ ...getSettings(), outputDir: r.filePaths[0] });
    store.setSetting('settings', settingsCache);
    return { ok: true, outputDir: r.filePaths[0] };
  });
  handle('secret:set', (p) => {
    if (p.name !== 'anthropicApiKey') return { ok: false, error: 'Nama kredensial tidak dikenal' };
    const v = str(p.value, 300).trim();
    if (v && !/^sk-ant-[A-Za-z0-9_\-]{20,}$/.test(v)) return { ok: false, error: 'Format API key Anthropic tidak dikenali.' };
    secrets.set('anthropicApiKey', v || null);
    return { ok: true, has: !!v };
  });
  handle('secret:status', () => ({ anthropicApiKey: secrets.has('anthropicApiKey'), available: secrets.available() }));
  handle('setup:testAi', async () => {
    // Uji koneksi minimal (1 panggilan kecil, dicatat di AI Credit Monitor).
    try {
      const d = await claude.callJson({ sessionId: null, purpose: 'connection_test', system: 'Jawab hanya JSON.', prompt: 'Balas {"ok": true}', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, maxTokens: 200 });
      return { ok: !!(d && d.ok) };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  handle('setup:complete', () => { settingsCache = mergeSettings({ ...getSettings(), firstRunDone: true }); store.setSetting('settings', settingsCache); return { ok: true }; });
}

app.whenReady().then(() => {
  app.setAppUserModelId('id.aja.creativestudio');
  // Hanya file di dalam folder produksi yang boleh dilayani ke renderer (preview video & thumbnail).
  protocol.handle('aja-media', (req) => {
    const u = new URL(req.url);
    const file = decodeURIComponent(u.pathname.replace(/^\//, ''));
    if (!insideOutput(file) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString(), { headers: req.headers });
  });
  recovered = store.recoverInterrupted();
  if (recovered.length) logger.warn('recovery', `${recovered.length} pekerjaan ditandai Interrupted saat start`);
  registerIpc();
  createWindow();
  createTray();
  board.on('change', (snap) => send('employees', snap));
  alex.on('status', (st) => send('status', st));
  alex.on('activity', (a) => send('activity', a));
  alex.on('notify', (n) => notify(n.title, n.body));
  setInterval(() => send('resources', { ...resources(getSettings().outputDir), power: power.active() }), 3000);
});

app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
app.on('window-all-closed', () => { if (!alex.running) { app.isQuitting = true; app.quit(); } });
app.on('before-quit', () => { app.isQuitting = true; power.release(); try { store.close(); } catch (_) { /* sudah */ } });
process.on('uncaughtException', (e) => logger.error('main', 'uncaughtException: ' + (e && e.stack)));
process.on('unhandledRejection', (e) => logger.error('main', 'unhandledRejection: ' + (e && e.stack)));
