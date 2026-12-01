'use strict';
const path = require('path');
const os = require('os');
const { DEFAULT_COMPOSITION } = require('./constants');

const ENGINE_URL = 'https://ai-animation-engine-studio.netlify.app/';

function defaultSettings() {
  return {
    companyName: 'AJA Creative Studio',
    outputDir: path.join(os.homedir(), 'Documents', 'AJA Creative Studio'),
    engineUrl: ENGINE_URL,
    // ----- produksi -----
    target: 5,
    composition: { ...DEFAULT_COMPOSITION },
    customTheme: '',
    creativeDirection: '',
    language: 'id',
    durationSec: 45, // target 30-60 detik
    narratorTone: 'hangat dan emosional',
    preset: { style: 'soft', music: 'auto', res: '1080', fps: 30, sfx: true, subtitles: true, elModel: 'eleven_v3' },
    requireAndisa: true, // tolak produksi jika suara ANDISA (ElevenLabs) belum terhubung di mesin
    // ----- AI -----
    aiProvider: 'claude-cli', // 'claude-cli' (langganan via Claude Code) | 'anthropic-api' (opsional, berbayar)
    cliModel: 'opus',
    apiModel: 'claude-opus-5-5',
    maxAiCallsPerSession: 3,
    apiBudgetUsdPerSession: 1.0,
    aiTimeoutSec: 600,
    // ----- browser -----
    browserMode: 'visible', // 'visible' | 'background'
    browserChannel: 'msedge', // Edge selalu ada di Windows 10/11; fallback 'chrome'
    pageLoadTimeoutSec: 90,
    produceTimeoutSec: 900,
    renderTimeoutSec: 1800,
    // ----- keandalan -----
    maxPreSubmitRetries: 2,
    autoRetryAfterSubmit: false, // percobaan ulang setelah naskah dikirim ke mesin dapat memakai kuota ElevenLabs
    minFreeDiskMb: 1500,
    preventSleep: true,
    deepDecodeCheck: true,
    // ----- tampilan -----
    theme: 'dark',
    lightAnimation: false,
    notificationSound: true,
    firstRunDone: false,
  };
}

function mergeSettings(saved) {
  const d = defaultSettings();
  if (!saved || typeof saved !== 'object') return d;
  const out = { ...d, ...saved };
  out.preset = { ...d.preset, ...(saved.preset || {}) };
  out.composition = saved.composition && typeof saved.composition === 'object' ? saved.composition : d.composition;
  return out;
}

// Validasi input dari renderer sebelum disimpan (IPC tidak dipercaya begitu saja).
function sanitizeSettingsPatch(patch) {
  const d = defaultSettings();
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in d)) continue;
    const t = typeof d[k];
    if (k === 'composition') {
      const comp = {};
      for (const [ck, cv] of Object.entries(v || {})) {
        const n = Math.max(0, Math.min(50, parseInt(cv, 10) || 0));
        if (/^[a-z_]{2,30}$/.test(ck) && n > 0) comp[ck] = n;
      }
      out.composition = comp;
    } else if (k === 'preset') {
      out.preset = { ...d.preset };
      for (const [pk, pv] of Object.entries(v || {})) if (pk in d.preset) out.preset[pk] = typeof d.preset[pk] === 'number' ? Number(pv) : typeof d.preset[pk] === 'boolean' ? !!pv : String(pv);
    } else if (t === 'number') {
      const n = Number(v); if (Number.isFinite(n)) out[k] = n;
    } else if (t === 'boolean') out[k] = !!v;
    else if (t === 'string') out[k] = String(v).slice(0, 4000);
  }
  if (out.target != null) out.target = Math.max(1, Math.min(50, Math.round(out.target)));
  if (out.durationSec != null) out.durationSec = Math.max(15, Math.min(120, Math.round(out.durationSec)));
  if (out.maxAiCallsPerSession != null) out.maxAiCallsPerSession = Math.max(1, Math.min(20, Math.round(out.maxAiCallsPerSession)));
  if (out.aiProvider && !['claude-cli', 'anthropic-api'].includes(out.aiProvider)) delete out.aiProvider;
  if (out.browserMode && !['visible', 'background'].includes(out.browserMode)) delete out.browserMode;
  if (out.browserChannel && !['msedge', 'chrome', 'chromium'].includes(out.browserChannel)) delete out.browserChannel;
  return out;
}

module.exports = { defaultSettings, mergeSettings, sanitizeSettingsPatch, ENGINE_URL };
