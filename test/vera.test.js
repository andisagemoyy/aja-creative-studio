'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { inspectVideo, makeThumbnail } = require('../src/qc/vera');
const { makeSample, tmpDir } = require('./helpers');

test('VERA: video valid 1080x1920 dengan audio lolos', async () => {
  const r = await inspectVideo(makeSample('ok'));
  assert.ok(r.ok, JSON.stringify(r.checks));
  assert.strictEqual(r.width, 1080); assert.strictEqual(r.height, 1920); assert.ok(r.hasAudio);
  const th = path.join(tmpDir('th'), 'thumbnail.jpg');
  assert.ok(await makeThumbnail(makeSample('ok'), th));
  assert.ok(fs.statSync(th).size > 1000);
});
test('VERA: tanpa audio, resolusi salah, file rusak, file tidak ada -> gagal', async () => {
  const na = await inspectVideo(makeSample('noaudio'));
  assert.ok(!na.ok); assert.ok(na.checks.find((c) => c.name === 'stream audio' && !c.ok));
  const wr = await inspectVideo(makeSample('wrongres'));
  assert.ok(!wr.ok); assert.ok(wr.checks.find((c) => c.name === 'resolusi' && !c.ok));
  const co = await inspectVideo(makeSample('corrupt'));
  assert.ok(!co.ok, 'file rusak harus gagal');
  const nf = await inspectVideo('/tidak/ada.mp4');
  assert.ok(!nf.ok);
});
