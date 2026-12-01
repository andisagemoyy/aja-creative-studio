'use strict';
const crypto = require('crypto');
const { CATEGORIES, ENGINE_OPTIONS } = require('./constants');

// JSON Schema untuk satu batch produksi dari Claude (NOVA + LUNA + ARIA dalam satu permintaan).
const BATCH_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['videos'],
  properties: {
    videos: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['slot', 'category', 'theme', 'title', 'audience', 'narration', 'visual_description', 'character_direction', 'target_duration_sec', 'caption', 'hashtags', 'style', 'music'],
        properties: {
          slot: { type: 'integer' },
          category: { type: 'string' },
          theme: { type: 'string' },
          title: { type: 'string' },
          audience: { type: 'string' },
          narration: { type: 'string' },
          visual_description: { type: 'string' },
          character_direction: { type: 'string' },
          target_duration_sec: { type: 'integer' },
          caption: { type: 'string' },
          hashtags: { type: 'array', items: { type: 'string' } },
          style: { type: 'string', enum: Object.keys(ENGINE_OPTIONS.style) },
          music: { type: 'string', enum: Object.keys(ENGINE_OPTIONS.music) },
        },
      },
    },
  },
};

const MEETING_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['target', 'composition', 'creative_direction', 'excluded_categories', 'summary'],
  properties: {
    target: { type: 'integer' },
    composition: { type: 'object', additionalProperties: { type: 'integer' } },
    custom_theme: { type: 'string' },
    creative_direction: { type: 'string' },
    narrator_tone: { type: 'string' },
    duration_sec: { type: 'integer' },
    excluded_categories: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
  },
};

// Kata/penanda yang menandakan instruksi visual bocor ke naskah narator (akan ikut dibacakan ElevenLabs).
const STAGE_DIRECTION = /(\[[^\]]*\]|\((?:visual|scene|adegan|kamera|camera|sfx|musik|music|narator|narrator)[^)]*\)|^\s*(?:adegan|scene|visual|kamera|narator|narrator)\s*\d*\s*:)/im;

function countWords(s) { return (String(s).trim().match(/\S+/g) || []).length; }

function normalizeNarration(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function contentHash(title, narration) {
  const norm = (String(title) + '|' + String(narration)).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 32);
}

// Validasi satu item. Mengembalikan { ok, errors, value }.
function validateVideoItem(item, { expectedCategory, durationSec } = {}) {
  const errors = [];
  if (!item || typeof item !== 'object') return { ok: false, errors: ['item bukan objek'] };
  const req = BATCH_JSON_SCHEMA.properties.videos.items.required;
  for (const k of req) if (item[k] === undefined || item[k] === null) errors.push(`field ${k} kosong`);
  const str = (k, min, max) => {
    if (typeof item[k] !== 'string') { errors.push(`${k} harus teks`); return; }
    const len = item[k].trim().length;
    if (len < min) errors.push(`${k} terlalu pendek (${len})`);
    if (max && len > max) errors.push(`${k} terlalu panjang (${len})`);
  };
  str('title', 4, 120); str('theme', 3, 300); str('caption', 10, 2200); str('visual_description', 10, 3000); str('character_direction', 5, 2000);
  str('narration', 60, 3000);
  if (typeof item.narration === 'string') {
    if (STAGE_DIRECTION.test(item.narration)) errors.push('naskah narator mengandung instruksi visual/adegan (akan ikut dibacakan)');
    const w = countWords(item.narration);
    // Kecepatan bicara mesin ±2.3 kata/detik (dari mesin animasi). 30-60 detik ≈ 60-150 kata; beri toleransi.
    const target = durationSec || item.target_duration_sec || 45;
    const minW = Math.round(target * 2.3 * 0.55), maxW = Math.round(target * 2.3 * 1.6);
    if (w < minW) errors.push(`naskah terlalu pendek: ${w} kata (min ${minW})`);
    if (w > maxW) errors.push(`naskah terlalu panjang: ${w} kata (maks ${maxW})`);
  }
  if (!Array.isArray(item.hashtags) || item.hashtags.length < 3) errors.push('hashtag minimal 3');
  if (!(item.style in ENGINE_OPTIONS.style)) errors.push('style tidak didukung mesin');
  if (!(item.music in ENGINE_OPTIONS.music)) errors.push('music tidak didukung mesin');
  if (expectedCategory && item.category !== expectedCategory) errors.push(`kategori ${item.category} != ${expectedCategory}`);
  if (item.category && !(item.category in CATEGORIES)) errors.push('kategori tidak dikenal');
  const dur = Number(item.target_duration_sec);
  if (!Number.isFinite(dur) || dur < 15 || dur > 120) errors.push('target durasi di luar 15-120 detik');
  if (errors.length) return { ok: false, errors };
  const hashtags = [...new Set(item.hashtags.map((h) => '#' + String(h).replace(/^#+/, '').replace(/\s+/g, '').trim()).filter((h) => h.length > 1))].slice(0, 15);
  return {
    ok: true,
    errors: [],
    value: {
      category: item.category,
      theme: item.theme.trim(),
      title: item.title.trim(),
      audience: String(item.audience || '').trim(),
      narration: normalizeNarration(item.narration),
      visual: item.visual_description.trim(),
      character_direction: item.character_direction.trim(),
      target_duration: Math.round(dur),
      caption: item.caption.trim(),
      hashtags,
      style: item.style,
      music: item.music,
    },
  };
}

// Ekstraksi JSON yang toleran terhadap code fence dari output teks.
function extractJson(text) {
  if (text && typeof text === 'object') return text;
  const s = String(text || '').trim();
  try { return JSON.parse(s); } catch (_) { /* lanjut */ }
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch (_) { /* lanjut */ } }
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (_) { /* gagal */ } }
  throw new Error('Respons AI bukan JSON yang valid.');
}

module.exports = { BATCH_JSON_SCHEMA, MEETING_JSON_SCHEMA, validateVideoItem, extractJson, contentHash, countWords, normalizeNarration };
