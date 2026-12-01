'use strict';
// Selector ini DIAMBIL DARI DOM ASLI https://ai-animation-engine-studio.netlify.app/ pada Tahap 1 (2026-12-01),
// bukan karangan. Lihat docs/TAHAP-1-INSPEKSI-MESIN.md. Jika website berubah, perbarui file ini saja.
module.exports = Object.freeze({
  readyMarker: '#produce',
  tabButton: (p) => `.tabs button[data-p="${p}"]`, // story | cast | audio | look | ai | proj
  modeNative: '#m1',
  inputModeButton: (v) => `#inmode button[data-v="${v}"]`, // theme | script
  theme: '#theme',
  script: '#script',
  duration: '#dur',
  autoRender: '#autoRender',
  produce: '#produce',
  narrSourceButton: (v) => `#narrSrc button[data-v="${v}"]`, // engine | eleven | upload
  elVoice: '#elVoice',
  elModel: '#elModel',
  elStatus: '#elStatus',
  music: '#music',
  sfx: '#sfx',
  style: '#style',
  subOn: '#subOn',
  res: '#res',
  fps: '#fps',
  steps: '#steps',
  stepItems: '#steps li',
  renderBtn: '#renderBtn',
  renderProgressText: '#rtxt',
  renderBar: '#rbar',
  renderCancel: '#rcancel',
  out: '#out',
  outInfo: '#outInfo',
  download: '#dl',
  downloadInfo: '#dlInfo',
  toast: '#toast',
  // Kunci localStorage milik website (dibaca hanya untuk memeriksa KEBERADAAN, nilai kunci API tidak pernah dibaca).
  lsPrefs: 'aie:prefs',
  lsElKey: 'aie:elkey',
});
