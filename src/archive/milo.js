'use strict';
const fs = require('fs');
const path = require('path');

function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Membuat folder unik Productions/YYYY-MM-DD/Video-NNN
function allocateFolder(outputDir, date = new Date()) {
  const day = localDate(date);
  const base = path.join(outputDir, 'Productions', day);
  fs.mkdirSync(base, { recursive: true });
  const existing = fs.readdirSync(base).map((n) => /^Video-(\d+)$/.exec(n)).filter(Boolean).map((m) => Number(m[1]));
  let n = existing.length ? Math.max(...existing) + 1 : 1;
  for (;;) {
    const dir = path.join(base, `Video-${String(n).padStart(3, '0')}`);
    try { fs.mkdirSync(dir); return dir; } catch (e) { if (e.code !== 'EEXIST') throw e; n++; }
  }
}

function writeAtomic(file, content) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

function moveFile(src, dst) {
  try { fs.renameSync(src, dst); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(src, dst); fs.unlinkSync(src);
  }
}

/**
 * MILO - menyimpan hasil produksi secara terstruktur.
 * Isi: video.mp4, script.txt, caption.txt, metadata.json, thumbnail.jpg (oleh VERA), production-log.txt
 */
function archiveVideo({ folder, tmpVideo, video, qc, engineResult, log }) {
  const videoPath = path.join(folder, 'video.mp4');
  moveFile(tmpVideo, videoPath);
  writeAtomic(path.join(folder, 'script.txt'), `${video.title}\n\n${video.narration}\n`);
  writeAtomic(path.join(folder, 'caption.txt'), `${video.caption}\n\n${(video.hashtags || []).join(' ')}\n`);
  const meta = {
    id: video.id,
    title: video.title,
    category: video.category,
    theme: video.theme,
    audience: video.audience,
    narration: video.narration,
    visual_description: video.visual,
    character_direction: video.character_direction,
    target_duration_sec: video.target_duration,
    caption: video.caption,
    hashtags: video.hashtags,
    production_preset: video.preset,
    narrator: engineResult && engineResult.narration,
    engine_output_info: engineResult && engineResult.engineInfo,
    qc: qc && { ok: qc.ok, duration: qc.duration, width: qc.width, height: qc.height, has_audio: qc.hasAudio, checks: qc.checks },
    created_at: video.created_at,
    completed_at: new Date().toISOString(),
    app: 'AJA Creative Studio',
  };
  writeAtomic(path.join(folder, 'metadata.json'), JSON.stringify(meta, null, 2));
  writeAtomic(path.join(folder, 'production-log.txt'), (log || []).join('\n') + '\n');
  return videoPath;
}

module.exports = { allocateFolder, archiveVideo, localDate, writeAtomic };
