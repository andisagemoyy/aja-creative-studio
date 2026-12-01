'use strict';
const fs = require('fs');
const path = require('path');
const SEL = require('./engineSelectors');

class EngineError extends Error {
  constructor(msg, { code = 'ENGINE', submitted = false } = {}) { super(msg); this.code = code; this.submitted = submitted; }
}

/**
 * AXEL (Animation Operator) + REX (Rendering Operator).
 * Mengoperasikan website mesin animasi lewat Playwright memakai profil browser khusus AJA.
 * Tidak memakai AI. Penyelesaian dideteksi dari status DOM nyata (#steps, #produce.disabled, #out, event download),
 * bukan dari delay tetap.
 */
class EngineOperator {
  constructor({ logger, getSettings, profileDir, chromium }) {
    this.logger = logger; this.getSettings = getSettings; this.profileDir = profileDir;
    this.chromium = chromium || require('playwright-core').chromium;
    this.context = null; this.page = null; this.closing = false;
  }

  async open({ forceVisible = false } = {}) {
    if (this.context) return this.page;
    const s = this.getSettings();
    fs.mkdirSync(this.profileDir, { recursive: true });
    const opts = {
      headless: !forceVisible && s.browserMode === 'background',
      acceptDownloads: true,
      viewport: { width: 1360, height: 860 },
      args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
    };
    const channels = s.browserChannel === 'chromium' ? [undefined] : [s.browserChannel, s.browserChannel === 'msedge' ? 'chrome' : 'msedge', undefined];
    let lastErr;
    for (const channel of channels) {
      try {
        this.context = await this.chromium.launchPersistentContext(this.profileDir, { ...opts, ...(channel ? { channel } : {}) });
        this.logger.info('axel', `Browser dibuka (channel=${channel || 'chromium'}, headless=${opts.headless})`);
        break;
      } catch (e) { lastErr = e; this.logger.warn('axel', `Gagal membuka browser channel=${channel}: ${e.message.split('\n')[0]}`); }
    }
    if (!this.context) throw new EngineError('Browser tidak dapat dibuka. Pastikan Microsoft Edge atau Google Chrome terpasang. ' + (lastErr ? lastErr.message.split('\n')[0] : ''), { code: 'BROWSER' });
    this.context.on('close', () => { this.context = null; this.page = null; });
    this.page = this.context.pages()[0] || (await this.context.newPage());
    this.page.on('crash', () => this.logger.error('axel', 'Tab browser crash'));
    return this.page;
  }

  async close() {
    if (!this.context) return;
    this.closing = true;
    try { await this.context.close(); } catch (_) { /* sudah tertutup */ }
    this.context = null; this.page = null; this.closing = false;
  }

  async loadEngine() {
    const s = this.getSettings();
    const page = await this.open();
    try {
      await page.goto(s.engineUrl, { waitUntil: 'domcontentloaded', timeout: s.pageLoadTimeoutSec * 1000 });
      await page.waitForSelector(SEL.readyMarker, { state: 'visible', timeout: s.pageLoadTimeoutSec * 1000 });
    } catch (e) {
      throw new EngineError('Website mesin animasi gagal dimuat: ' + e.message.split('\n')[0], { code: 'NETWORK' });
    }
    return page;
  }

  // Memeriksa status suara ANDISA tanpa membaca nilai API key (hanya keberadaannya).
  async checkVoice() {
    const page = this.page || (await this.loadEngine());
    return page.evaluate(([prefsKey, keyKey]) => {
      let prefs = null;
      try { prefs = JSON.parse(localStorage.getItem(prefsKey)); } catch (e) { prefs = null; }
      const narr = (prefs && prefs.settings && prefs.settings.narr) || {};
      const sel = document.querySelector('#elVoice');
      const opt = sel && sel.selectedOptions && sel.selectedOptions[0];
      return {
        source: narr.src || 'engine',
        hasKey: !!localStorage.getItem(keyKey),
        voiceId: narr.elVoice ? 'set' : '',
        voiceName: narr.elVoiceName || (opt ? opt.textContent : ''),
        searchName: narr.elFind || '',
      };
    }, [SEL.lsPrefs, SEL.lsElKey]);
  }

  // Membuka website di mode terlihat agar CEO sendiri menghubungkan ElevenLabs (API key diketik CEO di website miliknya).
  async openForManualSetup() {
    await this.close();
    await this.open({ forceVisible: true });
    await this.loadEngine();
    await this.page.click(SEL.tabButton('audio')).catch(() => {});
    await this.page.click(SEL.narrSourceButton('eleven')).catch(() => {});
    return true;
  }

  async _selectIfExists(selector, value) {
    const page = this.page;
    const ok = await page.$eval(selector, (el, v) => [...el.options].some((o) => o.value === String(v)), value).catch(() => false);
    if (!ok) throw new EngineError(`Pilihan "${value}" tidak tersedia pada ${selector} di mesin animasi.`, { code: 'UNSUPPORTED' });
    await page.selectOption(selector, String(value));
  }

  async _setCheckbox(selector, on) {
    const cur = await this.page.isChecked(selector);
    if (cur !== !!on) await this.page.click(selector);
  }

  /**
   * Menjalankan satu video sampai file MP4 tersimpan di tmpPath.
   * hooks.onSubmitted() dipanggil TEPAT SEBELUM tombol Produksi diklik (agar DB tahu request berbayar mungkin terkirim).
   * hooks.onStage(stage, detail) untuk sinkronisasi status karyawan.
   */
  async produceVideo(video, { tmpDir, hooks = {}, signal } = {}) {
    const s = this.getSettings();
    const stage = (st, d) => hooks.onStage && hooks.onStage(st, d);
    const aborted = () => signal && signal.aborted;
    const page = await this.loadEngine();
    const preset = { ...s.preset, ...(video.preset || {}) };

    // 1) Mode 1 (native) - Mode 2 butuh Claude di dalam artifact dan tidak tersedia di versi web.
    stage('generating', 'Membuka mesin animasi & memeriksa pengaturan');
    await page.click(SEL.modeNative).catch(() => {});

    // 2) Suara ANDISA
    await page.click(SEL.tabButton('audio'));
    const voice = await this.checkVoice();
    if (s.requireAndisa) {
      if (!voice.hasKey || !voice.voiceId) throw new EngineError('Suara ANDISA belum terhubung di profil browser AJA. Buka Settings > Hubungkan ANDISA, lalu hubungkan ElevenLabs di website mesin.', { code: 'VOICE' });
      if (!/andisa/i.test(voice.voiceName)) throw new EngineError(`Suara ElevenLabs yang terpilih adalah "${voice.voiceName}", bukan ANDISA.`, { code: 'VOICE' });
    }
    if (voice.source !== 'eleven' && s.requireAndisa) await page.click(SEL.narrSourceButton('eleven'));
    if (preset.elModel) await this._selectIfExists(SEL.elModel, preset.elModel).catch((e) => this.logger.warn('axel', e.message));
    if (preset.music) await this._selectIfExists(SEL.music, preset.music);
    await this._setCheckbox(SEL.sfx, preset.sfx !== false);

    // 3) Gaya & resolusi
    await page.click(SEL.tabButton('look'));
    await this._selectIfExists(SEL.style, preset.style || 'soft');
    await this._setCheckbox(SEL.subOn, preset.subtitles !== false);
    await this._selectIfExists(SEL.res, String(preset.res || '1080'));
    await this._selectIfExists(SEL.fps, String(preset.fps || 30));

    // 4) Cerita: mode naskah manual, tema, naskah, durasi
    await page.click(SEL.tabButton('story'));
    await page.click(SEL.inputModeButton('script'));
    await page.fill(SEL.theme, video.title || video.theme || '');
    await page.fill(SEL.script, video.narration);
    await page.$eval(SEL.duration, (el, v) => {
      const min = Number(el.min || 0), max = Number(el.max || 600);
      el.value = String(Math.max(min, Math.min(max, v)));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, Number(video.target_duration || s.durationSec));
    await this._setCheckbox(SEL.autoRender, false); // render dipicu eksplisit agar setiap tahap terpantau
    const typed = await page.$eval(SEL.script, (el) => el.value);
    if (typed.trim() !== String(video.narration).trim()) throw new EngineError('Naskah tidak tertulis utuh di kolom naskah mesin.');
    if (aborted()) throw new EngineError('Dihentikan CEO', { code: 'ABORTED' });

    // 5) Produksi (sekali klik saja; tidak pernah diulang otomatis dalam percobaan yang sama)
    const produceEnabled = await page.isEnabled(SEL.produce);
    if (!produceEnabled) throw new EngineError('Tombol Produksi otomatis sedang nonaktif (mesin sibuk).');
    if (hooks.onSubmitted) await hooks.onSubmitted();
    stage('generating', 'Menekan Produksi otomatis');
    await page.click(SEL.produce);
    await page.waitForFunction(() => document.querySelector('#produce').disabled || document.querySelectorAll('#steps li.run, #steps li.err, #steps li.done').length > 0, null, { timeout: 15000 })
      .catch(() => { throw new EngineError('Mesin tidak merespons klik Produksi.', { submitted: true }); });
    await this._waitWithProgress(
      () => page.evaluate(() => {
        const items = [...document.querySelectorAll('#steps li')].map((li) => ({ s: li.className, t: (li.innerText || '').replace(/\s+/g, ' ').trim() }));
        return { busy: document.querySelector('#produce').disabled, items };
      }),
      (st) => !st.busy,
      (st) => { const run = st.items.find((x) => /\brun\b/.test(x.s)); if (run) stage('generating', run.t.slice(0, 140)); },
      s.produceTimeoutSec * 1000, signal, 'Produksi animasi');
    const prodState = await page.evaluate(() => [...document.querySelectorAll('#steps li')].map((li) => ({ s: li.className, t: (li.innerText || '').replace(/\s+/g, ' ').trim() })));
    const err = prodState.find((x) => /\berr\b/.test(x.s));
    if (err) throw new EngineError('Mesin melaporkan produksi gagal: ' + err.t.slice(0, 300), { submitted: true });
    const narrStep = prodState.find((x) => /Narasi suara/i.test(x.t));
    const renderEnabled = await page.isEnabled(SEL.renderBtn);
    if (!renderEnabled) throw new EngineError('Produksi selesai tetapi tombol Render tidak aktif.', { submitted: true });

    // 6) Render (REX)
    stage('rendering', 'Memulai render video');
    await page.click(SEL.renderBtn);
    await page.waitForFunction(() => document.querySelector('#renderBtn').disabled, null, { timeout: 15000 }).catch(() => {});
    await this._waitWithProgress(
      () => page.evaluate(() => ({ busy: document.querySelector('#renderBtn').disabled, out: !document.querySelector('#out').hidden, txt: (document.querySelector('#rtxt') || {}).textContent || '', bar: (document.querySelector('#rbar') || { style: {} }).style.width || '' })),
      (st) => !st.busy,
      (st) => stage('rendering', st.txt || st.bar),
      s.renderTimeoutSec * 1000, signal, 'Render video');
    const outVisible = await page.$eval(SEL.out, (el) => !el.hidden);
    if (!outVisible) {
      const last = await page.evaluate(() => { const li = [...document.querySelectorAll('#steps li')].pop(); return li ? li.innerText.replace(/\s+/g, ' ') : ''; });
      throw new EngineError('Render gagal: ' + last.slice(0, 300), { submitted: true });
    }
    const outInfo = await page.$eval(SEL.outInfo, (el) => el.textContent).catch(() => '');

    // 7) Download (event download nyata dari browser)
    stage('downloading', 'Mengunduh hasil render');
    fs.mkdirSync(tmpDir, { recursive: true });
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120000 }),
      page.click(SEL.download),
    ]).catch((e) => { throw new EngineError('Download tidak dimulai: ' + e.message.split('\n')[0], { submitted: true }); });
    const failure = await download.failure();
    if (failure) throw new EngineError('Download gagal: ' + failure, { submitted: true });
    const suggested = download.suggestedFilename();
    const tmpPath = path.join(tmpDir, `${video.id}${path.extname(suggested) || '.mp4'}`);
    await download.saveAs(tmpPath);
    const size = fs.statSync(tmpPath).size;
    if (size < 10 * 1024) throw new EngineError(`File hasil terlalu kecil (${size} byte).`, { submitted: true });
    return {
      tmpPath, suggestedName: suggested, engineInfo: outInfo,
      narration: { source: s.requireAndisa ? 'eleven' : voice.source, voiceName: voice.voiceName, step: narrStep ? narrStep.t : '' },
      steps: prodState,
    };
  }

  async _waitWithProgress(read, isDone, onProgress, timeoutMs, signal, label) {
    const start = Date.now();
    let lastKey = '';
    for (;;) {
      if (signal && signal.aborted) throw new EngineError('Dihentikan CEO', { code: 'ABORTED', submitted: true });
      if (!this.page || this.page.isClosed()) throw new EngineError(`Browser tertutup saat ${label}.`, { code: 'BROWSER', submitted: true });
      let st;
      try { st = await read(); } catch (e) { throw new EngineError(`Browser error saat ${label}: ${e.message.split('\n')[0]}`, { code: 'BROWSER', submitted: true }); }
      const key = JSON.stringify(st);
      if (key !== lastKey) { lastKey = key; try { onProgress(st); } catch (_) { /* UI */ } }
      if (isDone(st)) return st;
      if (Date.now() - start > timeoutMs) throw new EngineError(`${label} melebihi batas waktu ${Math.round(timeoutMs / 1000)} detik.`, { code: 'TIMEOUT', submitted: true });
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

module.exports = { EngineOperator, EngineError };
