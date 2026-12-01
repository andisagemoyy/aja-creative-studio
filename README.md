# AJA Creative Studio

Aplikasi desktop Windows: perusahaan virtual dengan 8 karyawan AI yang memproduksi video animasi 2D vertikal
memakai mesin milik CEO di https://ai-animation-engine-studio.netlify.app/ dan narator **ANDISA** (ElevenLabs).

> Status jujur setiap fitur ada di [docs/STATUS.md](docs/STATUS.md). Hasil inspeksi mesin di [docs/TAHAP-1-INSPEKSI-MESIN.md](docs/TAHAP-1-INSPEKSI-MESIN.md).

## Cara kerja (ONE AI BRAIN, MULTIPLE AUTOMATED WORKERS)

```
KERJA SEKARANG
  └─ ALEX (program)  : buat antrean dari target & komposisi, kunci tunggal anti produksi ganda
      └─ NOVA+LUNA+ARIA (1 panggilan Claude) : ide, judul, naskah narator, arahan visual, caption, hashtag → JSON tervalidasi
      └─ per video, berurutan:
           AXEL (Playwright) : buka mesin, mode naskah manual, isi tema & naskah, durasi, gaya, pastikan ElevenLabs ANDISA, klik Produksi SEKALI
           REX  (Playwright) : pantau #steps / render %, unduh lewat event download
           VERA (FFprobe/FFmpeg) : bisa dibaca, decode penuh, durasi, audio, resolusi
           MILO (program) : Documents/AJA Creative Studio/Productions/YYYY-MM-DD/Video-NNN/
  └─ semua karyawan kembali standby, laporan sesi, pencegah sleep dilepas
```

Claude **tidak** dipanggil untuk memantau loading, mengklik, atau mengunduh.

## Struktur

| Folder | Isi |
|---|---|
| `src/main` | Proses utama Electron: jendela, tray, notifikasi, IPC tervalidasi, safeStorage, pencegah sleep |
| `src/renderer` | UI (HTML/CSS/JS tanpa framework), kantor pixel art di Canvas (`office.js`) |
| `src/core` | SQLite (`db.js`), settings, skema & validasi JSON, komposisi tema, sumber daya sistem |
| `src/ai` | `claudeService.js` (Claude Code CLI atau Anthropic API), prompt |
| `src/automation` | `engineOperator.js` (AXEL/REX), `engineSelectors.js` (selector dari DOM asli) |
| `src/qc` | `vera.js` (FFprobe/FFmpeg) |
| `src/archive` | `milo.js` (folder & file hasil) |
| `src/queue` | `alex.js` (orchestrator & state machine), `employees.js` (status karyawan) |
| `test` | Unit + end-to-end terhadap mock mesin & CLI Claude palsu |

## Keamanan

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP ketat, navigasi & window baru diblokir.
- Renderer hanya bisa memanggil kanal IPC yang terdaftar; semua input disanitasi di proses utama.
- API key Anthropic (opsional) dienkripsi dengan Windows DPAPI lewat Electron `safeStorage`; tidak pernah di source, log, atau DB.
- API key ElevenLabs tetap di website mesin (profil browser AJA). Aplikasi hanya memeriksa **keberadaannya**, tidak membacanya.
- Profil browser terpisah: `%APPDATA%/AJA Creative Studio/browser-profile`.

## Penggunaan pertama

1. Pasang `AJA-Creative-Studio-Setup.exe` (atau jalankan versi Portable).
2. Pasang Claude Code (installer resmi): PowerShell → `irm https://claude.ai/install.ps1 | iex`, lalu `claude` → `/login`.
3. Buka aplikasi → First Run Setup → **Buka mesin di browser AJA** → tab *Suara & Musik* → ElevenLabs → tempel API key Anda → cari "ANDISA" → Hubungkan → **Periksa ANDISA**.
4. Dashboard → target 1 video → **KERJA SEKARANG** (uji pertama memakai kuota nyata).

## Pengembangan

```bash
npm ci
npm test              # 18 tes: unit + e2e (butuh Google Chrome & ffmpeg di PATH bila ffmpeg-static tak terunduh)
npm start             # jalankan aplikasi
npm run dist:win      # build installer + portable (di Windows)
```

Build resmi dibuat oleh GitHub Actions (`.github/workflows/build-windows.yml`) di `windows-latest`: tes, build NSIS + portable,
smoke test membuka aplikasi hasil build, instal senyap lalu membuka aplikasi hasil instal. Artefak: *AJA-Creative-Studio-windows*.

Data pengguna (`aja-studio.db`, log, profil browser) berada di `%APPDATA%/AJA Creative Studio` dan **tidak dihapus** saat update/uninstall.

Installer belum ditandatangani (tanpa code-signing certificate), sehingga Windows SmartScreen dapat menampilkan peringatan.
