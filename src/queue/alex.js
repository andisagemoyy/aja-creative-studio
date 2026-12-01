'use strict';
const { EventEmitter } = require('events');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { VIDEO_STATUS: VS, SESSION_STATUS: SS } = require('../core/constants');
const { planSlots, categoryLabel } = require('../core/composition');
const { BATCH_JSON_SCHEMA, MEETING_JSON_SCHEMA, validateVideoItem, contentHash } = require('../core/schema');
const { SYSTEM_PROMPT, buildBatchPrompt, MEETING_SYSTEM, buildMeetingPrompt } = require('../ai/prompts');
const { inspectVideo, makeThumbnail } = require('../qc/vera');
const { allocateFolder, archiveVideo } = require('../archive/milo');
const { freeDiskMb } = require('../core/system');
const { now } = require('../core/db');

/**
 * ALEX - General Manager. Program biasa (bukan AI) yang mengatur antrean, membagi tugas,
 * memantau progres, dan menulis laporan sesi. Produksi berjalan BERURUTAN (satu video sekaligus).
 */
class Alex extends EventEmitter {
  constructor({ store, logger, claude, engine, board, getSettings, power }) {
    super();
    Object.assign(this, { store, logger, claude, engine, board, getSettings, power });
    this.running = false;      // kunci tunggal: mencegah KERJA SEKARANG ganda / proses paralel
    this.pauseRequested = false;
    this.abort = null;
    this.sessionId = null;
    this.currentVideoId = null;
  }

  status() {
    const s = this.sessionId ? this.store.getSession(this.sessionId) : this.store.latestOpenSession();
    return {
      running: this.running,
      pauseRequested: this.pauseRequested,
      session: s,
      currentVideoId: this.currentVideoId,
      videos: s ? this.store.videosBySession(s.id) : [],
      stats: this.store.stats(),
      power: !!(this.power && this.power.active && this.power.active()),
    };
  }

  _emit() { this.emit('status', this.status()); }

  _log(emp, msg, opts = {}) { this.logger.info(emp, msg); this.store.logActivity(emp, msg, opts); this.emit('activity', { employee: emp, message: msg, at: now(), ...opts }); }

  // ================= KERJA SEKARANG =================
  async start(overrides = {}) {
    if (this.running) return { ok: false, error: 'Produksi sedang berjalan. Tombol KERJA SEKARANG diabaikan agar tidak terjadi produksi ganda.' };
    const s = { ...this.getSettings(), ...overrides };
    const disk = freeDiskMb(s.outputDir);
    if (disk != null && disk < s.minFreeDiskMb) return { ok: false, error: `Ruang disk tersisa ${disk} MB, minimal ${s.minFreeDiskMb} MB.` };
    const open = this.store.latestOpenSession();
    if (open && ['interrupted', 'paused', 'quota_exhausted'].includes(open.status) && !overrides.forceNew) {
      return { ok: false, needsDecision: true, sessionId: open.id, error: 'Ada sesi produksi yang belum selesai. Pilih LANJUTKAN atau mulai sesi baru.' };
    }
    if (open && overrides.forceNew) this.store.updateSession(open.id, { status: SS.STOPPED, ended_at: now(), note: 'Ditutup karena CEO memulai sesi baru.' });
    const session = this.store.createSession({ target: s.target, composition: s.composition, preset: s.preset, direction: s.creativeDirection });
    this.sessionId = session.id;
    this._launch(() => this._runSession(session.id, s));
    return { ok: true, sessionId: session.id };
  }

  async continueSession(sessionId) {
    if (this.running) return { ok: false, error: 'Produksi sedang berjalan.' };
    const session = this.store.getSession(sessionId);
    if (!session) return { ok: false, error: 'Sesi tidak ditemukan.' };
    // Hanya pekerjaan yang aman (belum dikirim ke mesin) yang otomatis dilanjutkan.
    for (const v of this.store.videosBySession(sessionId)) {
      if ([VS.INTERRUPTED, VS.PAUSED].includes(v.status) && !v.needs_confirmation) {
        this.store.setVideoStatus(v.id, v.narration ? VS.READY : VS.PENDING, { error: null });
      }
    }
    this.sessionId = sessionId;
    this.claude.resetSession(sessionId);
    this.claude.sessionCalls.set(sessionId, session.ai_calls || 0);
    const s = { ...this.getSettings(), target: session.target, composition: session.composition, preset: session.preset, creativeDirection: session.direction || '' };
    this._launch(() => this._runSession(sessionId, s));
    return { ok: true, sessionId };
  }

  // ULANGI PRODUKSI GAGAL. confirmPaid=true diperlukan untuk video yang naskahnya sudah pernah dikirim ke mesin.
  async retryFailed({ videoIds, confirmPaid = false } = {}) {
    if (this.running) return { ok: false, error: 'Produksi sedang berjalan.' };
    const candidates = this.store.listVideos({}).filter((v) => [VS.FAILED, VS.INTERRUPTED].includes(v.status) && (!videoIds || videoIds.includes(v.id)));
    const needConfirm = candidates.filter((v) => v.needs_confirmation || v.engine_submitted_at);
    if (needConfirm.length && !confirmPaid) {
      return { ok: false, needsConfirmation: true, count: needConfirm.length, videos: needConfirm.map((v) => ({ id: v.id, title: v.title })), error: `${needConfirm.length} video sudah pernah dikirim ke mesin animasi. Mengulang dapat memakai kuota ElevenLabs lagi.` };
    }
    const ready = candidates.filter((v) => v.narration);
    if (!ready.length) return { ok: false, error: 'Tidak ada video gagal yang bisa diulang (naskah belum ada).' };
    const sessionId = ready[0].session_id;
    for (const v of ready) this.store.setVideoStatus(v.id, VS.READY, { error: null, needs_confirmation: 0, engine_submitted_at: null });
    this.sessionId = sessionId;
    const session = this.store.getSession(sessionId);
    this.store.updateSession(sessionId, { status: SS.RUNNING, ended_at: null });
    const s = { ...this.getSettings(), preset: session.preset };
    this._launch(() => this._productionLoop(sessionId, s, { onlyIds: ready.map((v) => v.id) }).then(() => this._finish(sessionId)));
    return { ok: true, count: ready.length };
  }

  pause() {
    if (!this.running) return { ok: false, error: 'Tidak ada produksi yang berjalan.' };
    this.pauseRequested = true;
    this._log('alex', 'CEO meminta PAUSE. Video yang sedang diproses diselesaikan dulu agar kuota tidak terbuang.');
    this._emit();
    return { ok: true };
  }

  async stop() {
    if (!this.running) return { ok: false, error: 'Tidak ada produksi yang berjalan.' };
    this._log('alex', 'CEO menekan STOP. Menghentikan proses saat ini.', { level: 'warn' });
    this.pauseRequested = false;
    this.stopRequested = true;
    if (this.abort) this.abort.abort();
    await this.engine.close().catch(() => {});
    return { ok: true };
  }

  _launch(fn) {
    this.running = true; this.pauseRequested = false; this.stopRequested = false;
    if (this.power) this.power.acquire();
    this._emit();
    Promise.resolve().then(fn).catch((e) => {
      this.logger.error('alex', 'Kesalahan tak terduga: ' + (e && e.stack));
      this._log('alex', 'Kesalahan tak terduga: ' + e.message, { level: 'error' });
      if (this.sessionId) this.store.updateSession(this.sessionId, { status: SS.INTERRUPTED, note: e.message });
    }).finally(async () => {
      this.running = false; this.abort = null; this.currentVideoId = null;
      if (this.power) this.power.release();
      await this.engine.close().catch(() => {});
      this.board.allStandby();
      this._emit();
      this.emit('idle');
    });
  }

  // ================= SESI =================
  async _runSession(sessionId, s) {
    this.store.updateSession(sessionId, { status: SS.RUNNING });
    this.board.set('alex', { status: 'working', task: `Memimpin sesi #${sessionId}: target ${s.target} video` });
    let videos = this.store.videosBySession(sessionId);
    if (!videos.length) {
      const slots = planSlots(s.target, s.composition, { customTheme: s.customTheme });
      const preset = s.preset;
      slots.forEach((cat, i) => this.store.insertVideo({ id: newId(), session_id: sessionId, seq: i + 1, status: VS.PENDING, category: cat, theme: cat === 'custom' ? s.customTheme : null, title: null, narration: null, visual: null, target_duration: s.durationSec, caption: null, hashtags: [], preset, content_hash: null }));
      this._log('alex', `Antrean dibuat: ${slots.map(categoryLabel).join(', ')}`);
      this._emit();
    }
    const pending = this.store.videosBySession(sessionId).filter((v) => v.status === VS.PENDING);
    if (pending.length) {
      const ok = await this._writeBatch(sessionId, pending, s);
      if (!ok) return; // kuota/limit: sesi sudah ditandai, progres tersimpan
    }
    if (this.stopRequested) return this._markStopped(sessionId);
    await this._productionLoop(sessionId, s);
    await this._finish(sessionId);
  }

  // NOVA + LUNA + ARIA dalam SATU panggilan Claude
  async _writeBatch(sessionId, pending, s) {
    const ids = pending.map((v) => v.id);
    for (const id of ids) this.store.setVideoStatus(id, VS.WRITING);
    const team = ['nova', 'luna', 'aria'];
    const task = { nova: 'Riset ide & target audiens', luna: 'Menulis naskah narator', aria: 'Menyusun arahan visual' };
    for (const t of team) this.board.set(t, { status: 'meeting', task: `${task[t]} untuk ${pending.length} video (1 batch Claude)` });
    this._emit();
    let remaining = pending.slice();
    let attempt = 0;
    while (remaining.length && attempt < 2) {
      if (this.stopRequested) break;
      const slots = remaining.map((v) => v.category);
      const prompt = buildBatchPrompt({ slots, durationSec: s.durationSec, narratorTone: s.narratorTone, creativeDirection: s.creativeDirection, customTheme: s.customTheme, recentTitles: this.store.recentTitles(60) });
      let data;
      try {
        data = await this.claude.callJson({ sessionId, purpose: attempt === 0 ? 'production_batch' : 'production_batch_retry', system: SYSTEM_PROMPT, prompt, schema: BATCH_JSON_SCHEMA });
      } catch (e) {
        return this._handleAiError(sessionId, remaining, e);
      }
      const items = Array.isArray(data && data.videos) ? data.videos : [];
      const still = [];
      remaining.forEach((v, i) => {
        const item = items.find((x) => Number(x.slot) === i + 1) || items[i];
        const r = validateVideoItem(item, { expectedCategory: v.category, durationSec: s.durationSec });
        if (!r.ok) { still.push(v); this._log('luna', `Naskah slot ${v.seq} ditolak validasi: ${r.errors.join('; ')}`, { videoId: v.id, level: 'warn' }); return; }
        const hash = contentHash(r.value.title, r.value.narration);
        const dupTitle = this.store.recentTitles(500).some((t) => t.title && t.title.toLowerCase() === r.value.title.toLowerCase());
        if (this.store.hashExists(hash, v.id) || dupTitle) { still.push(v); this._log('alex', `Duplikat terdeteksi untuk slot ${v.seq} ("${r.value.title}")`, { videoId: v.id, level: 'warn' }); return; }
        const preset = { ...s.preset, style: r.value.style, music: r.value.music };
        this.store.updateVideo(v.id, { status: VS.READY, theme: r.value.theme, title: r.value.title, audience: r.value.audience, narration: r.value.narration, visual: r.value.visual, character_direction: r.value.character_direction, target_duration: r.value.target_duration, caption: r.value.caption, hashtags: r.value.hashtags, preset, content_hash: hash, error: null });
        this._log('luna', `Naskah siap: "${r.value.title}"`, { videoId: v.id });
      });
      remaining = still;
      attempt++;
    }
    for (const v of remaining) this.store.setVideoStatus(v.id, VS.FAILED, { error: 'Data dari Claude tidak lolos validasi setelah 1 kali percobaan ulang.' });
    const readyN = pending.length - remaining.length;
    for (const t of team) this.board.set(t, { status: 'standby', task: `Selesai: ${readyN} dari ${pending.length} konsep lolos validasi`, result: `${readyN}/${pending.length} konsep` });
    this._emit();
    return true;
  }

  _handleAiError(sessionId, videos, e) {
    const quota = e.code === 'QUOTA' || e.code === 'AI_LIMIT';
    for (const v of videos) this.store.setVideoStatus(v.id, VS.PENDING, { error: e.message });
    this.store.updateSession(sessionId, { status: quota ? SS.QUOTA : SS.INTERRUPTED, note: e.message });
    for (const t of ['nova', 'luna', 'aria']) this.board.set(t, { status: 'error', task: e.message, level: 'error' });
    this._log('alex', (quota ? 'Kuota/batas AI tercapai. ' : 'Panggilan Claude gagal. ') + e.message + ' Progres disimpan.', { level: 'error' });
    this.emit('notify', { title: quota ? 'Kuota AI habis' : 'Claude gagal', body: e.message });
    return false;
  }

  async _productionLoop(sessionId, s, { onlyIds } = {}) {
    for (;;) {
      if (this.stopRequested) return this._markStopped(sessionId);
      if (this.pauseRequested) {
        this.store.updateSession(sessionId, { status: SS.PAUSED });
        this._log('alex', 'Produksi dijeda. Tekan LANJUTKAN untuk meneruskan.');
        this.pauseRequested = false;
        this.emit('notify', { title: 'Produksi dijeda', body: 'Pekerjaan tersimpan. Tekan LANJUTKAN untuk meneruskan.' });
        return;
      }
      const queue = this.store.videosBySession(sessionId).filter((v) => v.status === VS.READY && (!onlyIds || onlyIds.includes(v.id)));
      if (!queue.length) return;
      const disk = freeDiskMb(s.outputDir);
      if (disk != null && disk < s.minFreeDiskMb) {
        this.store.updateSession(sessionId, { status: SS.PAUSED, note: `Disk tersisa ${disk} MB` });
        this._log('alex', `Produksi dijeda: ruang disk tersisa ${disk} MB.`, { level: 'error' });
        this.emit('notify', { title: 'Disk hampir penuh', body: `Tersisa ${disk} MB. Produksi dijeda.` });
        return;
      }
      await this._produceOne(queue[0], s);
      this._emit();
    }
  }

  async _produceOne(video, s) {
    this.currentVideoId = video.id;
    const log = [];
    const L = (emp, m, level) => { log.push(`${new Date().toISOString()} [${emp.toUpperCase()}] ${m}`); this._log(emp, m, { videoId: video.id, level }); };
    this.board.set('alex', { status: 'working', task: `Menugaskan "${video.title}" ke AXEL`, videoId: video.id });
    const tmpDir = path.join(s.outputDir, '.tmp');
    let preRetries = 0;
    for (;;) {
      this.abort = new AbortController();
      let submitted = false;
      this.store.updateVideo(video.id, { attempts: (this.store.getVideo(video.id).attempts || 0) + 1 });
      this.store.setVideoStatus(video.id, VS.GENERATING);
      this.board.set('axel', { status: 'working', task: `Mengoperasikan mesin: "${video.title}"`, videoId: video.id });
      this._emit();
      let result;
      try {
        result = await this.engine.produceVideo(this.store.getVideo(video.id), {
          tmpDir,
          signal: this.abort.signal,
          hooks: {
            onSubmitted: () => { submitted = true; this.store.updateVideo(video.id, { engine_submitted_at: now() }); L('axel', 'Naskah dikirim ke mesin animasi (Produksi otomatis ditekan sekali).'); },
            onStage: (stage, detail) => {
              if (stage === 'generating') { this.board.progress('axel', null, detail); }
              if (stage === 'rendering') {
                if (this.store.getVideo(video.id).status !== VS.RENDERING) { this.store.setVideoStatus(video.id, VS.RENDERING); this.board.set('axel', { status: 'standby', task: 'Menyerahkan ke REX', log: false }); this.board.set('rex', { status: 'working', task: `Memantau render "${video.title}"`, videoId: video.id }); this._emit(); }
                const m = /(\d+)%/.exec(detail || ''); this.board.progress('rex', m ? Number(m[1]) : null, detail);
              }
              if (stage === 'downloading') { this.store.setVideoStatus(video.id, VS.DOWNLOADING); this.board.set('rex', { status: 'working', task: 'Mengunduh video', videoId: video.id }); this._emit(); }
            },
          },
        });
        this.store.recordEngineRun({ video_id: video.id, narration_source: result.narration.source, voice_name: result.narration.voiceName, ok: true, detail: result.engineInfo });
        L('rex', `File diunduh: ${result.suggestedName}`);
      } catch (e) {
        submitted = submitted || !!e.submitted;
        this.store.recordEngineRun({ video_id: video.id, ok: false, detail: e.message });
        this.board.set('axel', { status: 'standby', task: 'Standby', log: false });
        this.board.set('rex', { status: 'standby', task: 'Standby', log: false });
        if (e.code === 'ABORTED' || this.stopRequested) {
          this.store.setVideoStatus(video.id, VS.INTERRUPTED, { error: 'Dihentikan CEO', needs_confirmation: submitted ? 1 : 0 });
          L('alex', 'Video dihentikan oleh CEO.', 'warn');
          return;
        }
        L('axel', `Gagal: ${e.message}`, 'error');
        const blocking = ['VOICE', 'UNSUPPORTED'].includes(e.code);
        if (!submitted && !blocking && preRetries < s.maxPreSubmitRetries) {
          preRetries++;
          L('alex', `Mencoba ulang (${preRetries}/${s.maxPreSubmitRetries}) karena kegagalan terjadi SEBELUM naskah dikirim ke mesin.`);
          await this.engine.close().catch(() => {});
          await sleep(3000 * preRetries);
          continue;
        }
        if (submitted && s.autoRetryAfterSubmit && preRetries < 1) {
          preRetries++;
          L('alex', 'Auto-retry setelah submit diaktifkan CEO: mencoba sekali lagi.');
          await this.engine.close().catch(() => {});
          continue;
        }
        if (blocking && !submitted) {
          // Masalah pengaturan (mis. ANDISA belum terhubung): video TIDAK digagalkan, tetap di antrean sampai CEO memperbaikinya.
          this.store.setVideoStatus(video.id, VS.READY, { error: e.message });
          this.pauseRequested = true;
          L('alex', 'Masalah pengaturan mesin. Video tetap di antrean dan produksi dijeda agar tidak membuang kuota.', 'error');
          this.emit('notify', { title: 'Produksi dijeda', body: e.message });
          return;
        }
        this.store.setVideoStatus(video.id, VS.FAILED, { error: e.message, needs_confirmation: submitted ? 1 : 0 });
        this.emit('notify', { title: 'Produksi gagal', body: `"${video.title}": ${e.message}` });
        return;
      }
      // ---------- VERA ----------
      this.board.set('rex', { status: 'standby', task: 'Standby', log: false });
      this.store.setVideoStatus(video.id, VS.VALIDATING);
      this.board.set('vera', { status: 'working', task: `Memeriksa file "${video.title}" (FFprobe/FFmpeg)`, videoId: video.id });
      this._emit();
      const p = s.preset || {};
      const expectW = String(p.res) === '720' ? 720 : 1080, expectH = expectW === 720 ? 1280 : 1920;
      let qc;
      try {
        qc = await inspectVideo(result.tmpPath, { expectWidth: expectW, expectHeight: expectH, minDuration: 15, maxDuration: 120, deepDecode: s.deepDecodeCheck });
      } catch (e) { qc = { ok: false, checks: [{ name: 'FFprobe/FFmpeg tersedia', ok: false, detail: e.message }] }; }
      for (const c of qc.checks) L('vera', `${c.ok ? 'LULUS' : 'GAGAL'} ${c.name}: ${c.detail}`, c.ok ? 'info' : 'warn');
      this.board.set('vera', { status: 'standby', task: qc.ok ? 'Video lolos pemeriksaan teknis' : 'Video TIDAK lolos pemeriksaan teknis', result: qc.ok ? 'lulus' : 'gagal', log: false });
      // ---------- MILO ----------
      this.board.set('milo', { status: 'working', task: `Mengarsipkan "${video.title}"`, videoId: video.id });
      const folder = allocateFolder(s.outputDir);
      const v = this.store.getVideo(video.id);
      let videoPath;
      try {
        videoPath = archiveVideo({ folder, tmpVideo: result.tmpPath, video: v, qc, engineResult: result, log });
        if (qc.ok) await makeThumbnail(videoPath, path.join(folder, 'thumbnail.jpg'), Math.min(2, Math.max(0.5, (qc.duration || 4) / 4)));
        fs.writeFileSync(path.join(folder, 'production-log.txt'), log.join('\n') + '\n');
      } catch (e) {
        this.store.setVideoStatus(video.id, VS.FAILED, { error: 'Gagal menyimpan file: ' + e.message, folder });
        this.board.set('milo', { status: 'error', task: 'Gagal menyimpan: ' + e.message, level: 'error' });
        return;
      }
      const fields = { folder, file_path: videoPath, duration: qc.duration || null, width: qc.width || null, height: qc.height || null, has_audio: qc.hasAudio ? 1 : 0, size_bytes: qc.size || null, qc: { ok: qc.ok, checks: qc.checks } };
      if (qc.ok) {
        this.store.setVideoStatus(video.id, VS.COMPLETED, { ...fields, completed_at: now(), error: null, needs_confirmation: 0 });
        this.board.set('milo', { status: 'standby', task: `Tersimpan: ${path.basename(path.dirname(videoPath))}/${path.basename(videoPath)}`, result: folder });
        this.emit('notify', { title: 'Video selesai', body: video.title });
      } else {
        const failed = qc.checks.filter((c) => !c.ok).map((c) => c.name).join(', ');
        this.store.setVideoStatus(video.id, VS.FAILED, { ...fields, error: 'Gagal QC teknis: ' + failed, needs_confirmation: 1 });
        this.board.set('milo', { status: 'standby', task: 'File gagal QC disimpan untuk diperiksa', log: false });
      }
      return;
    }
  }

  _markStopped(sessionId) {
    this.store.updateSession(sessionId, { status: SS.STOPPED, ended_at: now() });
    this._log('alex', 'Sesi dihentikan. Video yang sudah selesai tetap tersimpan.');
  }

  async _finish(sessionId) {
    const session = this.store.getSession(sessionId);
    if (!session || [SS.STOPPED, SS.PAUSED, SS.QUOTA, SS.INTERRUPTED].includes(session.status)) { this._emit(); return; }
    const vids = this.store.videosBySession(sessionId);
    const count = (st) => vids.filter((v) => v.status === st).length;
    const report = {
      target: session.target, completed: count(VS.COMPLETED), failed: count(VS.FAILED), interrupted: count(VS.INTERRUPTED),
      ai_calls: this.store.getSession(sessionId).ai_calls, started_at: session.started_at, ended_at: now(),
      videos: vids.map((v) => ({ seq: v.seq, title: v.title, status: v.status, error: v.error, folder: v.folder })),
    };
    const leftover = vids.some((v) => [VS.READY, VS.PENDING].includes(v.status));
    this.store.updateSession(sessionId, { status: leftover ? SS.PAUSED : SS.COMPLETED, ended_at: now(), report });
    this.board.set('alex', { status: 'standby', task: `Laporan sesi #${sessionId}: ${report.completed} selesai, ${report.failed} gagal dari target ${report.target}`, result: report });
    this.emit('notify', { title: 'Sesi produksi selesai', body: `${report.completed} video selesai, ${report.failed} gagal.` });
    this._emit();
  }

  // ================= RAPAT =================
  async meeting(instruction) {
    if (!instruction || String(instruction).trim().length < 5) return { ok: false, error: 'Instruksi rapat terlalu pendek.' };
    if (this.running) return { ok: false, error: 'Rapat bisa dilakukan setelah produksi selesai/dijeda agar kuota AI hemat.' };
    const s = this.getSettings();
    this.board.set('alex', { status: 'meeting', task: 'Rapat dengan CEO: menerjemahkan instruksi' });
    try {
      const data = await this.claude.callJson({ sessionId: null, purpose: 'meeting', system: MEETING_SYSTEM, prompt: buildMeetingPrompt(instruction, s), schema: MEETING_JSON_SCHEMA, maxTokens: 2000 });
      const result = sanitizeMeeting(data);
      const id = this.store.addMeeting(instruction, result);
      this.board.set('alex', { status: 'standby', task: 'Hasil rapat siap ditinjau CEO', result: result.summary });
      return { ok: true, id, result };
    } catch (e) {
      this.store.addMeeting(instruction, { error: e.message });
      this.board.set('alex', { status: 'error', task: 'Rapat gagal: ' + e.message, level: 'error' });
      return { ok: false, error: e.message };
    } finally { setTimeout(() => this.board.standby('alex'), 4000); }
  }
}

function sanitizeMeeting(d) {
  const { CATEGORIES } = require('../core/constants');
  const comp = {};
  for (const [k, v] of Object.entries(d.composition || {})) if (k in CATEGORIES && Number(v) > 0) comp[k] = Math.min(50, Math.round(Number(v)));
  const total = Object.values(comp).reduce((a, b) => a + b, 0);
  const target = Math.max(1, Math.min(50, Math.round(Number(d.target) || total || 5)));
  return {
    target, composition: Object.keys(comp).length ? comp : { campuran: target },
    custom_theme: String(d.custom_theme || '').slice(0, 300),
    creative_direction: String(d.creative_direction || '').slice(0, 1500),
    narrator_tone: String(d.narrator_tone || '').slice(0, 200),
    duration_sec: d.duration_sec ? Math.max(15, Math.min(120, Math.round(d.duration_sec))) : null,
    excluded_categories: (d.excluded_categories || []).filter((c) => c in CATEGORIES),
    summary: String(d.summary || '').slice(0, 600),
  };
}

function newId() { return 'vid_' + Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex'); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

module.exports = { Alex, sanitizeMeeting };
