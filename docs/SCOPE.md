# Back Office: scope MVP dan peta penggunaan AI

Status: draf v0.1 (2026-12-11). Sumber: "Riset 1 - Profil Studio Narta dan WP Build" + brief Hans/Dio.

## Ringkasan keputusan

| Keputusan | Pilihan | Alasan | Kapan diganti |
|---|---|---|---|
| Bangun vs beli | Bangun MVP kecil | Diminta; kode proyek NRT/WPB, aturan DP, dan alur WA spesifik | Jika tim cukup dengan Notion/ClickUp + AI, itu lebih murah dirawat (lihat Risiko) |
| Stack | Next.js 16 + SQLite (better-sqlite3) + Claude API | Satu proses, satu file database, mudah di-backup; cukup untuk 7 pengguna | Pindah ke Postgres jika perlu multi-server atau hosting serverless (Vercel) |
| Hosting | 1 VPS kecil / Railway / Fly dengan volume persisten | SQLite butuh disk persisten | Vercel tidak cocok selama memakai SQLite |
| Model AI | `claude-opus-5-5`, effort low/medium | Default terbaru; bisa diganti lewat `ANTHROPIC_MODEL` | Ganti ke Sonnet/Haiku jika biaya bulanan terlalu tinggi (keputusan client) |
| Prinsip AI | AI hanya membuat **draf**; manusia menyimpan/mengirim | Kesalahan AI ke klien mahal; tim kecil tetap bisa review cepat | - |

## Modul MVP (sudah dibangun)

1. **Login** per orang (email + password, sesi cookie bertanda tangan HMAC).
2. **Lead & brief**: input manual atau tempel chat WhatsApp → AI isi brief. Status lead, PIC.
3. **Proyek**: kode otomatis `NRT-YYYY-NNN` / `WPB-YYYY-NNN` (urut per agency per tahun, transaksi + UNIQUE). Jenis proyek vs retainer, status, DP, batas revisi, scope.
4. **Tugas**: per proyek, PIC, tenggat, status; halaman "Tugas saya".
5. **Alur konten** (khusus Studio Narta, `/projects/[id]/konten`): strategi & pilar dari brief klien, kalender bulanan, paket konten per post, dan approval klien lewat link pratinjau tanpa login (setujui / minta revisi, revisi dihitung per konten). Upload ke Instagram tetap manual.
6. **Laporan ke klien**: draf laporan bulanan per proyek, bisa disunting.
7. **Dashboard** (tanpa AI): tugas terlambat, proyek belum DP, lead baru, konten 7 hari ke depan belum disetujui.

## Di mana AI dipakai

| Fitur | Input | Output | Kenapa layak |
|---|---|---|---|
| Ekstrak brief WA | Chat WhatsApp mentah | Klien, agency, layanan, budget (kata klien), deadline, **daftar pertanyaan yang belum terjawab** | Klien masuk lewat WA (fakta riset); teks bebas → data terstruktur adalah kekuatan LLM |
| Pecah scope jadi tugas | Scope proyek + tanggal | 5–15 tugas dengan tenggat | Mengurangi kerja kecil berulang; hasil mudah dicek |
| Strategi & pilar konten | Brief klien + konten lama | Audiens, tone, pilar + porsi, hal yang dihindari, pertanyaan untuk klien | Riset awal paling makan waktu; hasil berupa draf yang disetujui tim |
| Kalender konten + caption | Arah bulan + pilar strategi + ide yang sudah dipakai | Ide, pilar, platform, draf caption | SMM adalah layanan paling sering (15 dari 23 portofolio, fakta riset) |
| Paket konten per post | Ide, pilar, caption, strategi | 3 variasi caption, hashtag, CTA, hook + naskah (Reels/TikTok), shot list | Pekerjaan berulang tiap post |
| Ringkas revisi klien | Komentar revisi dari link pratinjau | Daftar perbaikan per konten + hal yang ambigu | Komentar bebas jadi tugas yang bisa dikerjakan |
| Draf laporan bulanan | Tugas & konten tercatat | Laporan teks untuk klien | Laporan rutin, data sudah ada di sistem |

Semua panggilan AI: output terstruktur divalidasi skema, dicatat di tabel `ai_logs` (token, error), memakai fallback server bila ditolak, dan hasilnya ditandai label "AI".

## Di mana AI sengaja TIDAK dipakai

- **Dashboard/pengingat**: query pasti lebih cepat, gratis, tidak berhalusinasi.
- **Harga, diskon, DP, syarat bayar, kontrak**: risiko finansial/legal; prompt melarang AI menyentuhnya.
- **Perubahan status proyek/uang**: hanya manusia.
- **Posting otomatis ke Instagram/kirim WA ke klien**: belum; butuh review manusia + integrasi API resmi.
- **Desain bangunan WP Build** (gambar, struktur, RAB): di luar kemampuan yang bisa dipertanggungjawabkan.
- **Penilaian kinerja staf**: sensitif; AI boleh bantu menyusun SOP/checklist, bukan menilai orang.

## Fakta, estimasi, dugaan

- Fakta (riset): klien via WhatsApp per kota; SMM & photoshoot dominan; tidak ada paket/harga/DP publik; WP Build tanpa jejak web.
- Estimasi: biaya AI per pemakaian kecil (satu ekstraksi brief ≈ beberapa ribu token). Angka bulanan **belum diukur**; pantau `ai_logs` 2 minggu pertama.
- Dugaan (perlu dikonfirmasi): retainer SMM adalah sumber pendapatan utama; aturan "tidak mulai sebelum DP" diinginkan client.

## Belum terjawab / perlu dari client (jangan diasumsikan)

- **Dokumen konteks proyek** (konvensi penamaan file, daftar status proyek, status pembelian): belum diterima. Status di `lib/config.ts` adalah placeholder.
- Daftar "Pertanyaan terbuka untuk client" dari dokumen konteks: belum tersedia di proyek ini.
- Kebijakan DP, batas revisi, kill-fee: tidak ada di sumber publik.
- Apakah staf satu agency boleh melihat data agency lain (sekarang: semua user melihat semua).
- Alur pembelian material WP Build (modul "status pembelian" belum dibangun).

## Risiko

- **Adopsi**: tim terbiasa Excel/Drive/WA. Jika input data tidak konsisten, dashboard kosong. Mitigasi: mulai dari 1 alur (lead WA → proyek → tugas) selama 2 minggu.
- **Biaya perawatan**: aplikasi custom butuh orang yang merawat (update, backup). Alternatif lebih sederhana: Notion/ClickUp + AI bawaannya, dengan kode proyek manual.
- **Data klien ke API AI**: chat WA berisi data pribadi klien. Perlu persetujuan client dan kebijakan retensi.
- **SQLite**: satu server; backup file `data/*.db` wajib (harian).

## Berikutnya (urut prioritas, belum dibangun)

1. Ganti password & kelola user dari UI.
2. Penyesuaian status sesuai dokumen konteks.
3. Lampiran/link Google Drive per proyek, mengikuti konvensi penamaan file.
4. Modul pembelian WP Build (setelah alur dan statusnya jelas).
5. Asisten tanya-jawab atas data proyek (setelah data cukup dan terbukti dipakai).
