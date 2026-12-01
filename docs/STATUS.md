# Status Verifikasi — AJA Creative Studio v0.1.0

Label: **VERIFIED** (diuji dan lulus), **VERIFIED (mock)** (lulus terhadap tiruan, belum terhadap sistem asli), **NOT VERIFIED** (kode ada, belum diuji di kondisi nyata), **NOT IMPLEMENTED**.

| Kriteria (spesifikasi §23) | Status | Bukti / catatan |
|---|---|---|
| Aplikasi dapat dibuka di Windows | NOT VERIFIED → lihat GitHub Actions | Smoke test membuka app hasil build & hasil install di runner `windows-latest`. Belum diuji di laptop CEO. Di Linux: aplikasi Electron terbuka & bekerja (screenshot). |
| Tombol KERJA SEKARANG berfungsi | VERIFIED (mock) | Diklik lewat UI Electron sungguhan → sesi berjalan sampai selesai (demo `test/electron-demo.js`). Klik ganda ditolak. |
| Claude menghasilkan batch ide & naskah | VERIFIED (mock) | Diuji dengan CLI Claude PALSU yang meniru format `claude -p --output-format json`. Panggilan nyata ke Claude Code / Anthropic API **belum dijalankan** (menunggu login & persetujuan CEO). |
| Sistem memasukkan naskah ke mesin animasi | VERIFIED (mock) | Playwright + Chrome terhadap tiruan lokal dengan ID & perilaku yang disalin dari DOM asli. Belum dijalankan terhadap website asli. |
| Suara ANDISA digunakan | NOT VERIFIED | Aplikasi menolak produksi jika ANDISA belum terhubung (diuji). Hubungan ElevenLabs di profil browser AJA harus dilakukan CEO sekali. |
| Video berhasil diproduksi | NOT VERIFIED | Butuh uji 1 video dengan kuota nyata (Tahap 5) atas persetujuan CEO. |
| File MP4 tersimpan otomatis | VERIFIED (mock) | `Productions/YYYY-MM-DD/Video-NNN/` berisi video.mp4, script.txt, caption.txt, metadata.json, thumbnail.jpg, production-log.txt. |
| Antrean berjalan tanpa input berulang | VERIFIED (mock) | 5 video berurutan (2 galau, 1 motivasi, 1 horor, 1 realita) dalam 1 panggilan AI. |
| Progres tidak hilang saat aplikasi ditutup | VERIFIED | SQLite WAL; uji tutup-buka ulang → pekerjaan aktif menjadi Interrupted, yang selesai tetap. |
| Pekerjaan gagal dapat dipulihkan | VERIFIED (mock) | STOP saat render → Interrupted + wajib konfirmasi kuota → ULANGI → Completed. Kuota habis → LANJUTKAN → selesai. |
| Content Library menampilkan hasil aktual | VERIFIED (mock) | Thumbnail, pemutar video, naskah, caption, hasil QC dari file nyata hasil pipeline. |
| Karyawan virtual menunjukkan status nyata | VERIFIED (mock) | Status hanya diubah orchestrator saat proses nyata; semua kembali standby setelah selesai (diuji). |
| Sistem berhenti memanggil AI ketika selesai | VERIFIED (mock) | Hitungan panggilan = 1 per sesi; batas per sesi ditegakkan; tidak ada fallback otomatis ke API berbayar. |
| Installer `AJA-Creative-Studio-Setup.exe` + portable | Lihat hasil GitHub Actions | Build tidak dapat dijalankan di sandbox Linux ini; dibangun di `windows-latest`. |
| Code signing | NOT IMPLEMENTED | Tanpa sertifikat → Windows SmartScreen akan menampilkan peringatan "Windows protected your PC" → klik "More info" → "Run anyway". |
| Upload ke TikTok/IG/YouTube | NOT IMPLEMENTED (sesuai spesifikasi v1) | Arsitektur modular; video hanya disimpan lokal. |
| Pencarian tren aktual (NOVA) | NOT IMPLEMENTED | Tidak ada sumber data tren; prompt melarang klaim "viral". |
| Sisa kuota Claude Pro/Max & ElevenLabs | NOT IMPLEMENTED (tidak tersedia resmi) | Ditampilkan sebagai tidak tersedia, tidak dikarang. |
| Background (headless) mode di mesin asli | NOT VERIFIED | Render WebCodecs di headless belum diuji terhadap website asli. Default: visible. |
