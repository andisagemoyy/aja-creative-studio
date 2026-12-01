'use strict';
// Seluruh status pekerjaan yang dipersistenkan di SQLite (spesifikasi bagian 12).
const VIDEO_STATUS = Object.freeze({
  PENDING: 'Pending',
  RESEARCHING: 'Researching',
  WRITING: 'Writing',
  READY: 'Ready',
  GENERATING: 'Generating',
  RENDERING: 'Rendering',
  DOWNLOADING: 'Downloading',
  VALIDATING: 'Validating',
  COMPLETED: 'Completed',
  PAUSED: 'Paused',
  INTERRUPTED: 'Interrupted',
  FAILED: 'Failed',
});

// Status yang berarti proses sedang berlangsung. Jika aplikasi mati saat salah satu
// status ini aktif, pekerjaan ditandai Interrupted saat aplikasi dibuka kembali.
const ACTIVE_VIDEO_STATUSES = ['Researching', 'Writing', 'Generating', 'Rendering', 'Downloading', 'Validating'];

const SESSION_STATUS = Object.freeze({
  PLANNING: 'planning',
  RUNNING: 'running',
  PAUSED: 'paused',
  STOPPED: 'stopped',
  COMPLETED: 'completed',
  INTERRUPTED: 'interrupted',
  QUOTA: 'quota_exhausted',
});

const CATEGORIES = Object.freeze({
  galau: 'Galau',
  percintaan: 'Percintaan',
  motivasi: 'Motivasi',
  horor: 'Horor',
  realita: 'Realita kehidupan',
  laki_laki: 'Kehidupan laki-laki',
  keluarga: 'Keluarga',
  anak_harapan: 'Anak harapan orang tua',
  pengembangan_diri: 'Pengembangan diri',
  custom: 'Tema custom',
});

const DEFAULT_COMPOSITION = Object.freeze({ galau: 2, motivasi: 1, horor: 1, realita: 1 });

// Nilai yang benar-benar tersedia di mesin animasi (diverifikasi dari DOM pada Tahap 1).
const ENGINE_OPTIONS = Object.freeze({
  style: { soft: '2D lembut emosional', cinematic: 'Sinematik (grain, kontras)', pastel: 'Pastel cerah', outline: 'Kartun garis tegas' },
  music: { auto: 'Otomatis (ikut emosi)', sedih: 'Piano sedih', haru: 'Haru & strings', harapan: 'Penuh harapan', bahagia: 'Ceria', cinta: 'Hangat romantis', tegang: 'Tegang', tenang: 'Tenang ambient', none: 'Tanpa musik' },
  res: { 1080: '1080 × 1920', 720: '720 × 1280' },
  fps: { 24: '24', 30: '30', 60: '60' },
  elModel: { eleven_v3: 'Eleven v3 (paling ekspresif)', eleven_multilingual_v2: 'Multilingual v2 (stabil)' },
});

const EMPLOYEES = Object.freeze([
  { id: 'alex', name: 'ALEX', role: 'General Manager', room: 'manager', usesAI: false, color: '#5b8def' },
  { id: 'nova', name: 'NOVA', role: 'Content Researcher', room: 'research', usesAI: true, color: '#33b5a5' },
  { id: 'luna', name: 'LUNA', role: 'Scriptwriter', room: 'script', usesAI: true, color: '#b07ce8' },
  { id: 'aria', name: 'ARIA', role: 'Creative Director', room: 'creative', usesAI: true, color: '#f08a5d' },
  { id: 'axel', name: 'AXEL', role: 'Animation Operator', room: 'animation', usesAI: false, color: '#e05d78' },
  { id: 'rex', name: 'REX', role: 'Rendering Operator', room: 'rendering', usesAI: false, color: '#e2b33c' },
  { id: 'vera', name: 'VERA', role: 'Quality Control', room: 'qc', usesAI: false, color: '#4fb35d' },
  { id: 'milo', name: 'MILO', role: 'Content Archivist', room: 'library', usesAI: false, color: '#8d6e63' },
]);

module.exports = { VIDEO_STATUS, ACTIVE_VIDEO_STATUSES, SESSION_STATUS, CATEGORIES, DEFAULT_COMPOSITION, ENGINE_OPTIONS, EMPLOYEES };
