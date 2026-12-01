# Tahap 1 — Inspeksi Mesin Animasi

Tanggal inspeksi: 2026-12-01. Target: https://ai-animation-engine-studio.netlify.app/
Metode: baca DOM & kode inline di browser (read-only) + metadata deploy Netlify (read-only). **Website tidak diubah.**

## Temuan

| Hal | Hasil |
|---|---|
| Jenis website | Satu halaman statis (deploy manual "drop" di Netlify), skrip inline ±184 KB + `mp4-muxer` dari jsDelivr |
| Backend / API resmi | **Tidak ada**. Deploy tidak punya Functions, Edge Functions, redirect, atau form. Tidak ada source repo terhubung. |
| Metode integrasi | **Playwright** (otomasi browser) — sesuai aturan "jika tidak ada API, gunakan Playwright" |
| Render | Di dalam browser: WebCodecs → MP4 H.264 + AAC (fallback MediaRecorder). Resolusi 1080×1920 / 720×1280, FPS 24/30/60 |
| Download | Tombol `#dl` membuat `<a download>` dari Blob → event `download` di browser |
| ElevenLabs | Dipanggil langsung dari browser ke api.elevenlabs.io. API key disimpan website di `localStorage['aie:elkey']`, suara di `localStorage['aie:prefs'].settings.narr` (`src`, `elVoice`, `elVoiceName`). Pencarian default: "ANDISA" |
| Status ANDISA di profil Claude Browser saat inspeksi | **Belum terhubung** (`narr.src = "engine"`, `elVoice` kosong) |
| Kolom "arahan visual" | **Tidak ada** di website. Yang tersedia: tema, naskah (1 paragraf = 1 adegan), karakter, gaya animasi, musik, subtitle |
| Mode 2 (AI Sinematik) | Butuh Claude di dalam artifact; di versi web tertulis "AI Claude tidak tersedia di tampilan ini" → aplikasi memakai Mode 1 |

## Selector yang dipakai (semua ada di DOM asli)

Lihat `src/automation/engineSelectors.js`. Ringkasnya:

- Tab: `.tabs button[data-p=story|cast|audio|look|ai|proj]`
- Mode input: `#inmode button[data-v=theme|script]`
- Cerita: `#theme`, `#script`, `#dur` (range), `#autoRender`, `#produce`
- Suara: `#narrSrc button[data-v=engine|eleven|upload]`, `#elVoice`, `#elModel` (`eleven_v3`, `eleven_multilingual_v2`), `#music`, `#sfx`
- Gaya: `#style` (`soft`, `cinematic`, `pastel`, `outline`), `#subOn`, `#res` (`1080`, `720`), `#fps`
- Proses: `#steps li` (kelas `wait`/`run`/`done`/`err`), `#renderBtn`, `#rtxt`, `#rbar`, `#out`, `#outInfo`, `#dl`

## Deteksi selesai (tanpa fixed delay)

1. `produce()` menonaktifkan `#produce` selama berjalan dan menandai langkah `#steps li.run/done/err`.
2. Setelah selesai, `#produce` aktif kembali dan `#renderBtn` aktif bila sukses; `li.err` bila gagal.
3. `renderVideo()` menonaktifkan `#renderBtn`, menulis progres `Frame x / n · p%` di `#rtxt`, lalu menampilkan `#out` setelah file diverifikasi bisa diputar oleh browser.
4. `#dl` memicu event download Playwright → `download.saveAs()`.
