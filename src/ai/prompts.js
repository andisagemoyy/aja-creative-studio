'use strict';
const { categoryLabel } = require('../core/composition');
const { ENGINE_OPTIONS } = require('../core/constants');

const SYSTEM_PROMPT = `Anda adalah tim kreatif AJA Creative Studio yang bekerja dalam SATU kali jawaban:
NOVA (riset ide & target audiens), LUNA (penulis naskah narator), dan ARIA (creative director).
Anda menulis konten video animasi 2D storytelling vertikal (9:16) berdurasi pendek untuk media sosial Indonesia.
Narasi akan dibacakan oleh narator ANDISA melalui ElevenLabs.

Aturan mutlak:
- Bahasa Indonesia yang natural, hangat, tidak kaku, tidak terdengar seperti tulisan robot.
- Setiap naskah: hook kuat di kalimat pertama, alur jelas, emosi sesuai tema, penutup yang berkesan.
- Field "narration" HANYA berisi kalimat yang dibacakan narator. DILARANG menulis instruksi visual, nama adegan,
  label "Adegan 1:", tanda kurung siku, atau arahan kamera di dalam narration.
- Pisahkan narration menjadi 4-8 paragraf pendek (dipisah baris kosong); mesin animasi menjadikan satu paragraf = satu adegan.
- Arahan visual ditulis di "visual_description" dan "character_direction" (tidak dibacakan).
- Jangan mengklaim sesuatu sedang viral atau tren; Anda tidak punya data tren aktual.
- Hindari kekerasan grafis, konten seksual, SARA, dan klaim medis/keuangan menyesatkan. Horor cukup atmosferik.
- Jangan mengulang judul atau ide yang sudah pernah diproduksi (daftar diberikan).
- Gunakan hanya nilai style/music yang tersedia.
- Jawab HANYA dengan JSON sesuai skema, tanpa teks lain.`;

function buildBatchPrompt({ slots, durationSec, narratorTone, creativeDirection, customTheme, recentTitles, excludedCategories }) {
  const list = slots.map((c, i) => `${i + 1}. kategori="${c}" (${categoryLabel(c)})${c === 'custom' && customTheme ? ` — tema custom: ${customTheme}` : ''}`).join('\n');
  const recent = (recentTitles || []).slice(0, 60).map((t) => `- [${t.category}] ${t.title}`).join('\n') || '- (belum ada)';
  return `Buat ${slots.length} konsep video sekaligus, tepat satu objek per slot berikut (urutan sama, field "slot" = nomor slot, field "category" = nilai kategori persis):
${list}

Target durasi narasi per video: ${durationSec} detik (≈ ${Math.round(durationSec * 2.3)} kata; boleh ±20%).
Tone narator: ${narratorTone || 'hangat dan emosional'}.
${creativeDirection ? `Arahan kreatif CEO (wajib dipatuhi): ${creativeDirection}\n` : ''}${excludedCategories && excludedCategories.length ? `Jangan membuat konten kategori: ${excludedCategories.join(', ')}.\n` : ''}
Nilai "style" yang tersedia di mesin animasi: ${Object.entries(ENGINE_OPTIONS.style).map(([k, v]) => `${k} (${v})`).join(', ')}.
Nilai "music" yang tersedia: ${Object.entries(ENGINE_OPTIONS.music).map(([k, v]) => `${k} (${v})`).join(', ')}.

Judul yang SUDAH pernah diproduksi (jangan diulang, jangan dibuat mirip):
${recent}

Untuk setiap video isi: slot, category, theme (ide singkat), title (judul konten menarik, maks 80 karakter), audience (target penonton),
narration (naskah narator saja), visual_description (suasana, latar tempat, palet warna), character_direction (konsep tokoh & aksi),
target_duration_sec, caption (caption media sosial 1-3 kalimat, tanpa hashtag), hashtags (5-10 hashtag relevan), style, music.`;
}

const MEETING_SYSTEM = `Anda adalah ALEX, General Manager AJA Creative Studio. Terjemahkan instruksi CEO menjadi konfigurasi produksi dalam JSON.
Kategori yang valid: galau, percintaan, motivasi, horor, realita, laki_laki, keluarga, anak_harapan, pengembangan_diri, custom.
"composition" adalah peta kategori -> jumlah video; jumlah totalnya HARUS sama dengan "target".
Jika CEO menyebut tema khusus yang tidak cocok dengan kategori, pakai kategori "custom" dan isi "custom_theme".
Jika CEO tidak menyebut jumlah, gunakan target 5. Jangan mengarang data tren. "summary" = ringkasan 1-2 kalimat dalam bahasa Indonesia.
Jawab HANYA dengan JSON.`;

function buildMeetingPrompt(instruction, current) {
  return `Konfigurasi saat ini: target=${current.target}, komposisi=${JSON.stringify(current.composition)}, durasi=${current.durationSec} detik, tone="${current.narratorTone}".
Instruksi CEO: """${String(instruction).slice(0, 2000)}"""`;
}

module.exports = { SYSTEM_PROMPT, buildBatchPrompt, MEETING_SYSTEM, buildMeetingPrompt };
