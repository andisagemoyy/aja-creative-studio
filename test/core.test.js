'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { Store } = require('../src/core/db');
const { planSlots } = require('../src/core/composition');
const { validateVideoItem, extractJson, contentHash } = require('../src/core/schema');
const { sanitizeSettingsPatch, mergeSettings } = require('../src/core/settings');
const { tmpDir } = require('./helpers');

const goodItem = () => ({ slot: 1, category: 'galau', theme: 'Pulang tanpa kabar', title: 'Pesan yang Tak Pernah Terkirim', audience: 'Dewasa muda',
  narration: Array(4).fill('Ia menatap layar ponsel yang sunyi, menunggu satu pesan yang tak pernah datang, sementara hujan turun pelan di luar jendela kamarnya yang gelap.').join('\n\n'),
  visual_description: 'Kamar kos sempit, lampu temaram.', character_direction: 'Pemuda duduk memeluk lutut.', target_duration_sec: 45, caption: 'Ada rindu yang tak sempat diucapkan.', hashtags: ['galau', '#rindu', '#cerita'], style: 'soft', music: 'sedih' });

test('komposisi default 5 video: 2 galau, 1 motivasi, 1 horor, 1 realita', () => {
  const s = planSlots(5, { galau: 2, motivasi: 1, horor: 1, realita: 1 });
  assert.deepStrictEqual(s, ['galau', 'galau', 'motivasi', 'horor', 'realita']);
});
test('target lebih besar dari komposisi diisi bergiliran; lebih kecil dipotong', () => {
  assert.strictEqual(planSlots(7, { galau: 2 }).length, 7);
  assert.deepStrictEqual(planSlots(1, { galau: 2, horor: 1 }), ['galau']);
  assert.strictEqual(planSlots(3, { campuran: 3 }).length, 3);
});
test('validasi item: lolos + normalisasi hashtag', () => {
  const r = validateVideoItem(goodItem(), { expectedCategory: 'galau', durationSec: 45 });
  assert.ok(r.ok, r.errors.join(';'));
  assert.deepStrictEqual(r.value.hashtags, ['#galau', '#rindu', '#cerita']);
});
test('validasi menolak instruksi visual di naskah narator, style tak didukung, kategori salah', () => {
  const a = goodItem(); a.narration = '[Adegan 1: kamera zoom]\n\n' + a.narration;
  assert.match(validateVideoItem(a).errors.join(), /instruksi visual/);
  const b = goodItem(); b.style = 'anime3d';
  assert.match(validateVideoItem(b).errors.join(), /style/);
  assert.ok(!validateVideoItem(goodItem(), { expectedCategory: 'horor' }).ok);
  const c = goodItem(); c.narration = 'Terlalu pendek.';
  assert.ok(!validateVideoItem(c).ok);
});
test('extractJson toleran code fence', () => {
  assert.deepStrictEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => extractJson('bukan json'));
  assert.strictEqual(contentHash('A', 'b c'), contentHash('a', 'B  C'));
});
test('settings: patch disanitasi', () => {
  const p = sanitizeSettingsPatch({ target: 999, aiProvider: 'evil', composition: { galau: '3', 'x;drop': 2 }, unknown: 1 });
  assert.strictEqual(p.target, 50); assert.ok(!('aiProvider' in p)); assert.deepStrictEqual(p.composition, { galau: 3 }); assert.ok(!('unknown' in p));
  assert.strictEqual(mergeSettings(null).target, 5);
});
test('SQLite: data bertahan setelah ditutup & dibuka ulang, recovery menandai Interrupted', () => {
  const f = path.join(tmpDir('db'), 'x.db');
  let st = new Store(f);
  const s = st.createSession({ target: 2, composition: { galau: 2 }, preset: {}, direction: '' });
  st.insertVideo({ id: 'vid_a1', session_id: s.id, seq: 1, status: 'Completed', category: 'galau', title: 'A', narration: 'x', hashtags: [] });
  st.insertVideo({ id: 'vid_b2', session_id: s.id, seq: 2, status: 'Rendering', category: 'galau', title: 'B', narration: 'y', hashtags: [] });
  st.updateVideo('vid_b2', { engine_submitted_at: new Date().toISOString() });
  st.insertVideo({ id: 'vid_c3', session_id: s.id, seq: 3, status: 'Generating', category: 'galau', title: 'C', narration: 'z', hashtags: [] });
  st.updateSession(s.id, { status: 'running' });
  st.close(); // simulasi aplikasi mati
  st = new Store(f);
  assert.ok(st.integrityOk());
  const rec = st.recoverInterrupted();
  assert.strictEqual(rec.length, 2);
  assert.strictEqual(st.getVideo('vid_a1').status, 'Completed');
  assert.strictEqual(st.getVideo('vid_b2').status, 'Interrupted');
  assert.strictEqual(st.getVideo('vid_b2').needs_confirmation, true);
  assert.strictEqual(st.getVideo('vid_c3').needs_confirmation, false);
  assert.strictEqual(st.getSession(s.id).status, 'interrupted');
  st.close();
});
