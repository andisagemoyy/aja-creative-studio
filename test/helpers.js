'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync: run } = require('child_process');
const { binPaths } = require('../src/qc/vera');
const execFileSync = (cmd, args) => run(cmd === 'ffmpeg' ? binPaths().ffmpeg : cmd, args);

function tmpDir(name) { const d = fs.mkdtempSync(path.join(os.tmpdir(), `aja-${name}-`)); return d; }

let sampleCache = {};
function makeSample(kind = 'ok') {
  if (sampleCache[kind]) return sampleCache[kind];
  const dir = tmpDir('samples');
  const f = path.join(dir, `${kind}.mp4`);
  if (kind === 'ok') execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f]);
  if (kind === 'noaudio') execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30', '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f]);
  if (kind === 'wrongres') execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f]);
  if (kind === 'corrupt') { const ok = makeSample('ok'); const b = fs.readFileSync(ok); const c = Buffer.from(b); for (let i = Math.floor(c.length * 0.3); i < Math.floor(c.length * 0.7); i += 7) c[i] = 0xff ^ c[i]; fs.writeFileSync(f, c.subarray(0, Math.floor(c.length * 0.8))); }
  sampleCache[kind] = f;
  return f;
}

function startMockServer() {
  const page = fs.readFileSync(path.join(__dirname, 'fixtures', 'mock-engine.html'));
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/' ) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page); return; }
    const m = /^\/(ok|noaudio|wrongres|corrupt|sample)\.mp4$/.exec(u.pathname);
    if (m) { const f = makeSample(m[1] === 'sample' ? 'ok' : m[1]); res.writeHead(200, { 'content-type': 'video/mp4' }); fs.createReadStream(f).pipe(res); return; }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

const silentLogger = { info() {}, warn() {}, error() {} };

module.exports = { tmpDir, makeSample, startMockServer, silentLogger };
