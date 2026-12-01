'use strict';
const { spawn } = require('child_process');
const { extractJson } = require('../core/schema');
const { resolveClaudeCommand } = require('./resolveCli');

// Harga per 1 juta token (USD), Anthropic API first-party, per 2026-11. Hanya untuk ESTIMASI biaya provider API.
const API_PRICING = {
  'claude-opus-5-5': { in: 4, out: 20 },
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },
};

class QuotaError extends Error { constructor(msg) { super(msg); this.code = 'QUOTA'; } }
class AiLimitError extends Error { constructor(msg) { super(msg); this.code = 'AI_LIMIT'; } }
class AuthError extends Error { constructor(msg) { super(msg); this.code = 'AUTH'; } }

const QUOTA_RE = /(usage limit|limit reached|rate limit|quota|5-hour limit|weekly limit|credit balance is too low|out of credits|overloaded)/i;
const AUTH_RE = /(not logged in|please run \/login|invalid api key|authentication|unauthorized|401)/i;

/**
 * Satu-satunya "otak AI" aplikasi. Semua panggilan Claude lewat kelas ini sehingga batas per sesi,
 * pencatatan token/biaya, dan penanganan kuota berlaku seragam.
 */
class ClaudeService {
  constructor({ store, logger, getSettings, getApiKey, cliCommand }) {
    this.store = store; this.logger = logger; this.getSettings = getSettings; this.getApiKey = getApiKey;
    this.cliOverride = cliCommand || null;
    this.sessionCalls = new Map();
    this.sessionSpend = new Map();
  }

  _cli() {
    if (this.cliOverride) return typeof this.cliOverride === 'object' ? { prefixArgs: [], env: {}, ...this.cliOverride } : { cmd: this.cliOverride, prefixArgs: [], env: {} };
    return resolveClaudeCommand();
  }

  async checkCli() {
    const c = this._cli();
    if (!c) return { installed: false, error: 'Claude Code CLI tidak ditemukan.' };
    try {
      const out = await runProcess(c, ['--version'], '', 20000);
      return { installed: true, version: out.stdout.trim() };
    } catch (e) {
      return { installed: false, error: e.message };
    }
  }

  // Panggilan generik yang menghasilkan JSON tervalidasi skema.
  async callJson({ sessionId, purpose, system, prompt, schema, maxTokens = 16000 }) {
    const s = this.getSettings();
    if (sessionId != null) {
      const used = this.sessionCalls.get(sessionId) || 0;
      if (used >= s.maxAiCallsPerSession) throw new AiLimitError(`Batas ${s.maxAiCallsPerSession} panggilan AI per sesi tercapai. Produksi dihentikan dan progres disimpan.`);
      if (s.aiProvider === 'anthropic-api') {
        const spent = this.sessionSpend.get(sessionId) || 0;
        if (spent >= s.apiBudgetUsdPerSession) throw new AiLimitError(`Batas anggaran API $${s.apiBudgetUsdPerSession} per sesi tercapai.`);
      }
      this.sessionCalls.set(sessionId, used + 1);
    }
    const started = Date.now();
    const provider = s.aiProvider;
    const rec = { session_id: sessionId, provider, purpose, ok: false };
    try {
      const r = provider === 'anthropic-api'
        ? await this._callApi({ system, prompt, schema, maxTokens, model: s.apiModel, timeoutMs: s.aiTimeoutSec * 1000 })
        : await this._callCli({ system, prompt, schema, model: s.cliModel, timeoutMs: s.aiTimeoutSec * 1000 });
      Object.assign(rec, { ok: true, model: r.model, input_tokens: r.inputTokens, output_tokens: r.outputTokens, cost_usd: r.costUsd, cost_is_estimate: true, duration_ms: Date.now() - started });
      if (sessionId != null && r.costUsd && provider === 'anthropic-api') this.sessionSpend.set(sessionId, (this.sessionSpend.get(sessionId) || 0) + r.costUsd);
      this.store.recordAiCall(rec);
      if (sessionId != null) this.store.incrementSessionAiCalls(sessionId);
      return r.data;
    } catch (e) {
      Object.assign(rec, { ok: false, error: String(e.message).slice(0, 500), duration_ms: Date.now() - started, model: provider === 'anthropic-api' ? s.apiModel : s.cliModel });
      this.store.recordAiCall(rec);
      if (sessionId != null) this.store.incrementSessionAiCalls(sessionId);
      throw e;
    }
  }

  resetSession(sessionId) { this.sessionCalls.delete(sessionId); this.sessionSpend.delete(sessionId); }

  // ---- Provider 1: Claude Code CLI (autentikasi resmi langganan pengguna, `claude /login`) ----
  async _callCli({ system, prompt, schema, model, timeoutMs }) {
    const args = ['-p', '--output-format', 'json', '--model', model, '--tools', '', '--no-session-persistence',
      '--system-prompt', system, '--json-schema', JSON.stringify(schema)];
    let out;
    try {
      const c = this._cli();
      if (!c) { const e = new Error('not found'); e.code = 'ENOENT'; throw e; }
      out = await runProcess(c, args, prompt, timeoutMs);
    } catch (e) {
      const text = (e.stdout || '') + (e.stderr || '') + e.message;
      if (e.code === 'ENOENT') throw new AuthError('Claude Code CLI belum terpasang. Buka Settings > First Run Setup untuk panduan instalasi resmi.');
      if (QUOTA_RE.test(text)) throw new QuotaError('Kuota Claude habis/terbatas: ' + firstLine(text));
      if (AUTH_RE.test(text)) throw new AuthError('Claude Code belum login. Jalankan "claude" lalu /login di terminal.');
      throw new Error('Claude CLI gagal: ' + firstLine(text));
    }
    let env;
    try { env = JSON.parse(out.stdout); } catch (_) { throw new Error('Output Claude CLI tidak dapat dibaca sebagai JSON.'); }
    if (env.is_error || (env.subtype && env.subtype !== 'success')) {
      const msg = String(env.result || env.subtype || 'error');
      if (QUOTA_RE.test(msg)) throw new QuotaError('Kuota Claude habis/terbatas: ' + firstLine(msg));
      if (AUTH_RE.test(msg)) throw new AuthError('Claude Code belum login: ' + firstLine(msg));
      throw new Error('Claude CLI mengembalikan error: ' + firstLine(msg));
    }
    const data = env.structured_output != null ? env.structured_output : extractJson(env.result);
    const u = env.usage || {};
    return {
      data,
      model,
      inputTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
      outputTokens: u.output_tokens || 0,
      // total_cost_usd dari CLI adalah estimasi setara API; untuk paket langganan ini BUKAN tagihan nyata.
      costUsd: typeof env.total_cost_usd === 'number' ? env.total_cost_usd : null,
    };
  }

  // ---- Provider 2 (opsional): Anthropic API dengan API key milik CEO, hanya jika dipilih eksplisit ----
  async _callApi({ system, prompt, schema, maxTokens, model, timeoutMs }) {
    const key = await this.getApiKey();
    if (!key) throw new AuthError('API key Anthropic belum disimpan di Settings.');
    const Anthropic = require('@anthropic-ai/sdk');
    const AnthropicClient = Anthropic.default || Anthropic;
    const client = new AnthropicClient({ apiKey: key, timeout: timeoutMs, maxRetries: 1 });
    let resp;
    try {
      resp = await client.messages.create({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      });
    } catch (e) {
      const status = e && e.status;
      if (status === 429 || status === 529 || QUOTA_RE.test(String(e.message))) throw new QuotaError('Batas/kuota Anthropic API tercapai: ' + firstLine(e.message));
      if (status === 401 || status === 403) throw new AuthError('API key Anthropic ditolak.');
      throw new Error('Anthropic API gagal: ' + firstLine(e.message));
    }
    if (resp.stop_reason === 'refusal') throw new Error('Claude menolak permintaan ini (refusal).');
    if (resp.stop_reason === 'max_tokens') throw new Error('Respons Claude terpotong (max_tokens).');
    const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const p = API_PRICING[model] || API_PRICING['claude-opus-5-5'];
    const u = resp.usage || {};
    const inTok = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    return { data: extractJson(text), model, inputTokens: inTok, outputTokens: u.output_tokens || 0, costUsd: (inTok * p.in + (u.output_tokens || 0) * p.out) / 1e6 };
  }
}

function firstLine(s) { return String(s || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 2).join(' ').slice(0, 300); }

function runProcess(c, args, stdin, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(c.cmd, [...c.prefixArgs, ...args], { shell: false, windowsHide: true, env: { ...process.env, ...c.env } });
    } catch (e) { reject(e); return; }
    let stdout = '', stderr = '', done = false;
    const timer = setTimeout(() => { if (!done) { done = true; child.kill(); const e = new Error(`Timeout ${Math.round(timeoutMs / 1000)} detik`); e.stdout = stdout; e.stderr = stderr; reject(e); } }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(timer); e.stdout = stdout; e.stderr = stderr; reject(e); });
    child.on('close', (code) => {
      if (done) return; done = true; clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else { const e = new Error(`exit ${code}: ${firstLine(stderr || stdout)}`); e.stdout = stdout; e.stderr = stderr; reject(e); }
    });
    if (stdin) child.stdin.write(stdin);
    child.stdin.end();
  });
}

module.exports = { ClaudeService, QuotaError, AiLimitError, AuthError, runProcess, API_PRICING };
