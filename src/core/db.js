'use strict';
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { ACTIVE_VIDEO_STATUSES } = require('./constants');

const SCHEMA_VERSION = 1;

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
   CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS sessions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     status TEXT NOT NULL,
     target INTEGER NOT NULL,
     composition TEXT NOT NULL,
     preset TEXT NOT NULL,
     direction TEXT,
     note TEXT,
     ai_calls INTEGER NOT NULL DEFAULT 0,
     started_at TEXT NOT NULL,
     ended_at TEXT,
     report TEXT
   );
   CREATE TABLE IF NOT EXISTS videos (
     id TEXT PRIMARY KEY,
     session_id INTEGER NOT NULL REFERENCES sessions(id),
     seq INTEGER NOT NULL,
     status TEXT NOT NULL,
     category TEXT NOT NULL,
     theme TEXT,
     title TEXT,
     audience TEXT,
     narration TEXT,
     visual TEXT,
     character_direction TEXT,
     target_duration INTEGER,
     caption TEXT,
     hashtags TEXT,
     preset TEXT,
     content_hash TEXT,
     attempts INTEGER NOT NULL DEFAULT 0,
     engine_submitted_at TEXT,
     needs_confirmation INTEGER NOT NULL DEFAULT 0,
     error TEXT,
     folder TEXT,
     file_path TEXT,
     duration REAL,
     width INTEGER,
     height INTEGER,
     has_audio INTEGER,
     size_bytes INTEGER,
     qc TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     completed_at TEXT
   );
   CREATE INDEX IF NOT EXISTS idx_videos_status ON videos(status);
   CREATE INDEX IF NOT EXISTS idx_videos_hash ON videos(content_hash);
   CREATE TABLE IF NOT EXISTS ai_calls (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     session_id INTEGER,
     provider TEXT NOT NULL,
     model TEXT,
     purpose TEXT NOT NULL,
     input_tokens INTEGER,
     output_tokens INTEGER,
     cost_usd REAL,
     cost_is_estimate INTEGER NOT NULL DEFAULT 1,
     ok INTEGER NOT NULL,
     error TEXT,
     duration_ms INTEGER,
     created_at TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS engine_runs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     video_id TEXT NOT NULL,
     narration_source TEXT,
     voice_name TEXT,
     ok INTEGER NOT NULL,
     detail TEXT,
     created_at TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     employee TEXT NOT NULL,
     video_id TEXT,
     message TEXT NOT NULL,
     level TEXT NOT NULL DEFAULT 'info',
     created_at TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS idx_activity_emp ON activity(employee, id);
   CREATE TABLE IF NOT EXISTS meetings (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     instruction TEXT NOT NULL,
     result TEXT,
     applied INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL
   );`,
];

function now() { return new Date().toISOString(); }

class Store {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.db = new Database(file);
    // WAL + synchronous NORMAL: tahan crash/listrik mati tanpa kehilangan transaksi yang sudah commit.
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = FULL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  migrate() {
    const check = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'").get();
    let version = 0;
    if (check) {
      const row = this.db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
      version = row ? Number(row.value) : 0;
    }
    const tx = this.db.transaction(() => {
      for (let i = version; i < MIGRATIONS.length; i++) this.db.exec(MIGRATIONS[i]);
      this.db.prepare("INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(SCHEMA_VERSION));
    });
    tx();
  }

  integrityOk() {
    const r = this.db.pragma('quick_check', { simple: true });
    return r === 'ok';
  }

  close() { this.db.close(); }

  // ---------- settings ----------
  getSetting(key, fallback) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(key);
    if (!row) return fallback;
    try { return JSON.parse(row.value); } catch (_) { return fallback; }
  }
  setSetting(key, value) {
    this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
  }

  // ---------- sessions ----------
  createSession({ target, composition, preset, direction }) {
    const info = this.db.prepare('INSERT INTO sessions(status,target,composition,preset,direction,started_at) VALUES(?,?,?,?,?,?)')
      .run('planning', target, JSON.stringify(composition), JSON.stringify(preset), direction || null, now());
    return this.getSession(info.lastInsertRowid);
  }
  getSession(id) {
    const s = this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id);
    return s ? hydrateSession(s) : null;
  }
  latestOpenSession() {
    const s = this.db.prepare("SELECT * FROM sessions WHERE status IN ('planning','running','paused','interrupted','quota_exhausted') ORDER BY id DESC LIMIT 1").get();
    return s ? hydrateSession(s) : null;
  }
  updateSession(id, fields) { update(this.db, 'sessions', id, fields); }
  incrementSessionAiCalls(id) { this.db.prepare('UPDATE sessions SET ai_calls = ai_calls + 1 WHERE id=?').run(id); }
  listSessions(limit = 20) { return this.db.prepare('SELECT * FROM sessions ORDER BY id DESC LIMIT ?').all(limit).map(hydrateSession); }

  // ---------- videos ----------
  insertVideo(v) {
    const t = now();
    this.db.prepare(`INSERT INTO videos(id,session_id,seq,status,category,theme,title,audience,narration,visual,character_direction,
      target_duration,caption,hashtags,preset,content_hash,created_at,updated_at)
      VALUES(@id,@session_id,@seq,@status,@category,@theme,@title,@audience,@narration,@visual,@character_direction,
      @target_duration,@caption,@hashtags,@preset,@content_hash,@created_at,@updated_at)`).run({
      theme: null, title: null, audience: null, narration: null, visual: null, character_direction: null, target_duration: null, caption: null, content_hash: null, ...v,
      hashtags: JSON.stringify(v.hashtags || []), preset: JSON.stringify(v.preset || {}), created_at: v.created_at || t, updated_at: t,
    });
    return this.getVideo(v.id);
  }
  getVideo(id) {
    const v = this.db.prepare('SELECT * FROM videos WHERE id=?').get(id);
    return v ? hydrateVideo(v) : null;
  }
  updateVideo(id, fields) { update(this.db, 'videos', id, { ...fields, updated_at: now() }); }
  setVideoStatus(id, status, extra = {}) { this.updateVideo(id, { status, ...extra }); }
  videosBySession(sessionId) { return this.db.prepare('SELECT * FROM videos WHERE session_id=? ORDER BY seq').all(sessionId).map(hydrateVideo); }
  listVideos({ status, category, q, limit = 500 } = {}) {
    const where = []; const args = {};
    if (status) { where.push('status=@status'); args.status = status; }
    if (category) { where.push('category=@category'); args.category = category; }
    if (q) { where.push('(title LIKE @q OR narration LIKE @q OR caption LIKE @q OR theme LIKE @q)'); args.q = `%${q}%`; }
    const sql = `SELECT * FROM videos ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${Number(limit) | 0}`;
    return this.db.prepare(sql).all(args).map(hydrateVideo);
  }
  deleteVideo(id) { this.db.prepare('DELETE FROM videos WHERE id=?').run(id); }
  hashExists(hash, exceptId) {
    return !!this.db.prepare("SELECT 1 FROM videos WHERE content_hash=? AND id<>? AND status NOT IN ('Failed') LIMIT 1").get(hash, exceptId || '');
  }
  recentTitles(limit = 60) {
    return this.db.prepare("SELECT title, category FROM videos WHERE title IS NOT NULL AND status NOT IN ('Failed') ORDER BY created_at DESC LIMIT ?").all(limit);
  }
  nextFolderSeq(dateStr) {
    const row = this.db.prepare("SELECT COUNT(*) n FROM videos WHERE folder LIKE ?").get(`%${dateStr}%`);
    return row.n + 1;
  }
  // Dipanggil saat aplikasi start: pekerjaan yang "sedang berjalan" saat aplikasi mati menjadi Interrupted.
  recoverInterrupted() {
    const rows = this.db.prepare(`SELECT * FROM videos WHERE status IN (${ACTIVE_VIDEO_STATUSES.map(() => '?').join(',')})`).all(...ACTIVE_VIDEO_STATUSES);
    const tx = this.db.transaction(() => {
      for (const r of rows) {
        // Jika naskah sudah dikirim ke mesin (berpotensi memakai kuota ElevenLabs), wajib konfirmasi CEO sebelum diulang.
        const needs = r.engine_submitted_at && !r.file_path ? 1 : 0;
        this.db.prepare('UPDATE videos SET status=?, needs_confirmation=?, error=?, updated_at=? WHERE id=?')
          .run('Interrupted', needs, `Terputus saat status ${r.status} (aplikasi ditutup/crash).`, now(), r.id);
      }
      this.db.prepare("UPDATE sessions SET status='interrupted' WHERE status IN ('planning','running')").run();
    });
    tx();
    return rows.map((r) => ({ id: r.id, previous: r.status, title: r.title }));
  }

  // ---------- AI usage ----------
  recordAiCall(c) {
    this.db.prepare(`INSERT INTO ai_calls(session_id,provider,model,purpose,input_tokens,output_tokens,cost_usd,cost_is_estimate,ok,error,duration_ms,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(c.session_id || null, c.provider, c.model || null, c.purpose, c.input_tokens ?? null, c.output_tokens ?? null,
      c.cost_usd ?? null, c.cost_is_estimate ? 1 : 0, c.ok ? 1 : 0, c.error || null, c.duration_ms ?? null, now());
  }
  aiUsageSummary() {
    const all = this.db.prepare(`SELECT provider, COUNT(*) calls, SUM(ok) ok_calls, SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END) failed_calls,
      SUM(COALESCE(input_tokens,0)) input_tokens, SUM(COALESCE(output_tokens,0)) output_tokens, SUM(COALESCE(cost_usd,0)) cost_usd
      FROM ai_calls GROUP BY provider`).all();
    const batches = this.db.prepare("SELECT COUNT(*) n FROM ai_calls WHERE purpose='production_batch' AND ok=1").get().n;
    const retries = this.db.prepare("SELECT COUNT(*) n FROM ai_calls WHERE purpose LIKE '%retry%'").get().n;
    const recent = this.db.prepare('SELECT * FROM ai_calls ORDER BY id DESC LIMIT 30').all();
    const engine = this.db.prepare(`SELECT COUNT(*) runs, SUM(ok) ok_runs, SUM(CASE WHEN narration_source='eleven' THEN 1 ELSE 0 END) eleven_runs FROM engine_runs`).get();
    return { byProvider: all, batches, retries, recent, engine };
  }
  recordEngineRun(r) {
    this.db.prepare('INSERT INTO engine_runs(video_id,narration_source,voice_name,ok,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(r.video_id, r.narration_source || null, r.voice_name || null, r.ok ? 1 : 0, r.detail || null, now());
  }

  // ---------- activity ----------
  logActivity(employee, message, { videoId, level = 'info' } = {}) {
    this.db.prepare('INSERT INTO activity(employee,video_id,message,level,created_at) VALUES(?,?,?,?,?)').run(employee, videoId || null, message, level, now());
  }
  activity({ employee, limit = 100 } = {}) {
    if (employee) return this.db.prepare('SELECT * FROM activity WHERE employee=? ORDER BY id DESC LIMIT ?').all(employee, limit);
    return this.db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?').all(limit);
  }

  // ---------- meetings ----------
  addMeeting(instruction, result) {
    const info = this.db.prepare('INSERT INTO meetings(instruction,result,created_at) VALUES(?,?,?)').run(instruction, result ? JSON.stringify(result) : null, now());
    return info.lastInsertRowid;
  }
  markMeetingApplied(id) { this.db.prepare('UPDATE meetings SET applied=1 WHERE id=?').run(id); }
  meetings(limit = 20) {
    return this.db.prepare('SELECT * FROM meetings ORDER BY id DESC LIMIT ?').all(limit).map((m) => ({ ...m, result: m.result ? JSON.parse(m.result) : null }));
  }

  stats() {
    const c = (s) => this.db.prepare('SELECT COUNT(*) n FROM videos WHERE status=?').get(s).n;
    return {
      completed: c('Completed'), failed: c('Failed'), interrupted: c('Interrupted'),
      queued: this.db.prepare("SELECT COUNT(*) n FROM videos WHERE status IN ('Pending','Ready','Paused')").get().n,
      total: this.db.prepare('SELECT COUNT(*) n FROM videos').get().n,
    };
  }
}

const SAFE_COL = /^[a-z_]+$/;
function update(db, table, id, fields) {
  const keys = Object.keys(fields).filter((k) => SAFE_COL.test(k));
  if (!keys.length) return;
  const vals = keys.map((k) => {
    const v = fields[k];
    if (v !== null && typeof v === 'object') return JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  });
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...vals, id);
}

function hydrateSession(s) {
  return { ...s, composition: safeJson(s.composition, {}), preset: safeJson(s.preset, {}), report: safeJson(s.report, null) };
}
function hydrateVideo(v) {
  return { ...v, hashtags: safeJson(v.hashtags, []), preset: safeJson(v.preset, {}), qc: safeJson(v.qc, null), has_audio: v.has_audio == null ? null : !!v.has_audio, needs_confirmation: !!v.needs_confirmation };
}
function safeJson(s, fb) { if (s == null) return fb; try { return JSON.parse(s); } catch (_) { return fb; } }

module.exports = { Store, now };
