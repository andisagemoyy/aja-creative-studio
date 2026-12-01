'use strict';
const { CATEGORIES } = require('./constants');

// Menyusun daftar slot kategori untuk satu sesi berdasarkan target dan komposisi CEO.
// Contoh: target 5, {galau:2, motivasi:1, horor:1, realita:1} -> [galau, galau, motivasi, horor, realita]
// 'campuran' = campuran otomatis: kategori dipilih bergiliran dari seluruh daftar.
function planSlots(target, composition, { customTheme } = {}) {
  const n = Math.max(1, Math.min(50, Math.round(target)));
  const entries = Object.entries(composition || {}).filter(([k, v]) => v > 0 && (k in CATEGORIES || k === 'campuran'));
  const slots = [];
  for (const [k, v] of entries) for (let i = 0; i < v; i++) slots.push(k);
  const mixPool = Object.keys(CATEGORIES).filter((k) => k !== 'custom' || customTheme);
  let mi = 0;
  // Jika komposisi lebih sedikit dari target, sisanya diisi berputar dari komposisi (atau campuran otomatis).
  const base = slots.length ? slots.slice() : ['campuran'];
  let bi = 0;
  while (slots.length < n) { slots.push(base[bi % base.length]); bi++; }
  const trimmed = slots.slice(0, n);
  return trimmed.map((k) => {
    if (k === 'campuran') { const c = mixPool[mi % mixPool.length]; mi++; return c; }
    return k;
  });
}

function categoryLabel(k) { return CATEGORIES[k] || k; }

module.exports = { planSlots, categoryLabel };
