'use strict';
const { spawn } = require('child_process');
const fs = require('fs');

// Lokasi FFmpeg/FFprobe yang dikemas (ffmpeg-static / ffprobe-static). Di dalam asar, binary ada di app.asar.unpacked.
function binPaths() {
  const fix = (p) => (p ? p.replace('app.asar' + require('path').sep, 'app.asar.unpacked' + require('path').sep) : p);
  let ffmpeg = process.env.AJA_FFMPEG, ffprobe = process.env.AJA_FFPROBE;
  if (!ffmpeg) { try { ffmpeg = fix(require('ffmpeg-static')); } catch (_) { ffmpeg = 'ffmpeg'; } }
  if (!ffprobe) { try { ffprobe = fix(require('ffprobe-static').path); } catch (_) { ffprobe = 'ffprobe'; } }
  if (ffmpeg && ffmpeg !== 'ffmpeg' && !fs.existsSync(ffmpeg)) ffmpeg = 'ffmpeg';
  if (ffprobe && ffprobe !== 'ffprobe' && !fs.existsSync(ffprobe)) ffprobe = 'ffprobe';
  return { ffmpeg, ffprobe };
}

function run(cmd, args, timeoutMs = 300000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); reject(new Error(`${cmd} timeout`)); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/**
 * VERA - pemeriksaan TEKNIS (bukan penilaian kreatif): dapat dibaca, tidak rusak, durasi, audio, resolusi.
 */
async function inspectVideo(file, { expectWidth = 1080, expectHeight = 1920, minDuration = 15, maxDuration = 120, deepDecode = true } = {}) {
  const { ffmpeg, ffprobe } = binPaths();
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  if (!fs.existsSync(file)) return { ok: false, checks: [{ name: 'file ada', ok: false, detail: 'file tidak ditemukan' }] };
  const size = fs.statSync(file).size;
  add('ukuran file', size > 50 * 1024, `${(size / 1048576).toFixed(2)} MB`);
  const probe = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 60000);
  if (probe.code !== 0) { add('ffprobe membaca file', false, probe.err.trim().slice(0, 300)); return finalize(checks, {}); }
  let info; try { info = JSON.parse(probe.out); } catch (_) { add('ffprobe membaca file', false, 'output tidak valid'); return finalize(checks, {}); }
  add('ffprobe membaca file', true, info.format && info.format.format_name);
  const v = (info.streams || []).find((s) => s.codec_type === 'video');
  const a = (info.streams || []).find((s) => s.codec_type === 'audio');
  const duration = Number((info.format && info.format.duration) || (v && v.duration) || 0);
  add('stream video', !!v, v ? `${v.codec_name} ${v.width}x${v.height}` : 'tidak ada');
  add('stream audio', !!a, a ? `${a.codec_name} ${a.sample_rate || ''}Hz` : 'tidak ada audio');
  add('durasi', duration >= minDuration && duration <= maxDuration, `${duration.toFixed(1)} dtk (rentang ${minDuration}-${maxDuration})`);
  if (v) add('resolusi', v.width === expectWidth && v.height === expectHeight, `${v.width}x${v.height} (target ${expectWidth}x${expectHeight})`);
  if (deepDecode) {
    const dec = await run(ffmpeg, ['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'], 600000);
    add('decode penuh tanpa error', dec.code === 0 && !dec.err.trim(), dec.err.trim().slice(0, 300) || 'ok');
  }
  return finalize(checks, { duration, width: v ? v.width : null, height: v ? v.height : null, hasAudio: !!a, size, codec: v && v.codec_name, format: info.format && info.format.format_name });
}

function finalize(checks, meta) { return { ok: checks.every((c) => c.ok), checks, ...meta }; }

async function makeThumbnail(file, out, atSec = 1) {
  const { ffmpeg } = binPaths();
  const r = await run(ffmpeg, ['-y', '-v', 'error', '-ss', String(atSec), '-i', file, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', out], 60000);
  return r.code === 0 && fs.existsSync(out);
}

async function ffmpegAvailable() {
  const { ffmpeg, ffprobe } = binPaths();
  try {
    const a = await run(ffmpeg, ['-version'], 15000); const b = await run(ffprobe, ['-version'], 15000);
    return { ok: a.code === 0 && b.code === 0, ffmpeg, ffprobe };
  } catch (e) { return { ok: false, error: e.message, ffmpeg, ffprobe }; }
}

module.exports = { inspectVideo, makeThumbnail, ffmpegAvailable, binPaths };
