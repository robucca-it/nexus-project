# Back Office

Sistem operasional internal untuk Studio Narta (NRT) dan WP Build (WPB): proyek berkode `NRT/WPB-YYYY-NNN`, tugas, kalender konten, dan laporan klien, dengan AI untuk membuat draf.

Scope, peta AI, dan pertanyaan terbuka: [docs/SCOPE.md](docs/SCOPE.md).

## Menjalankan lokal

Butuh Node.js 22+.

```bash
npm install
cp .env.example .env.local   # isi ANTHROPIC_API_KEY dan SESSION_SECRET
SEED_USERS="Nama:email@domain:ALL:admin" npm run seed   # cetak password awal
npm run dev                   # http://localhost:3000
```

`SESSION_SECRET`: string acak minimal 32 karakter, mis. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Kunci API Anthropic: buat di Claude Console, isi `ANTHROPIC_API_KEY`. Tanpa kunci, aplikasi tetap jalan; tombol AI menampilkan pesan bahwa AI belum aktif.

## Cek

```bash
npm test          # unit test: kode proyek, sesi/password, tanggal
npm run typecheck
npm run lint
npm run build
```

## Deploy

Aplikasi memakai SQLite, jadi butuh **disk persisten**: VPS kecil, Railway, atau Fly.io dengan volume. Jangan deploy ke Vercel selama memakai SQLite.

```bash
npm run build && npm start   # set env yang sama dengan .env.local
```

Jalankan di belakang reverse proxy HTTPS (Railway, Fly, atau nginx) yang mengisi `X-Forwarded-For`: batas percobaan login per IP memakai header ini. Batas per email tetap berlaku tanpa proxy.

Backup harian file `DATABASE_PATH` (dan file `-wal`).

Droplet Ubuntu 24.04 (DigitalOcean): `deploy/setup-droplet.sh` memasang Node 22, Caddy (HTTPS otomatis), systemd, firewall, dan backup harian. Jalankan sebagai root: `ADMIN_NAME="Nama" ADMIN_EMAIL="email@domain" bash setup-droplet.sh`.

Update otomatis: setiap merge ke `main` menjalankan `.github/workflows/ci-deploy.yml` (typecheck, lint, test, build), lalu memperbarui server lewat SSH ke `narta-update`. Pemasangan sekali jalan: `deploy/setup-autodeploy.sh`; secret GitHub yang dibutuhkan: `DEPLOY_HOST`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`. Update manual di server: `narta-update`.

## Fitur proyek

Fitur per proyek dibuka dari menu **Fitur** di sidebar (di HP: tombol menu di kanan atas); daftarnya di `lib/features.ts`. Dari halaman sebuah proyek, menu itu membuka fitur untuk proyek tersebut; dari halaman lain, proyek yang terakhir dipilih. Proyek bisa diganti di dalam halaman fiturnya. WP Build: Moodboard, Model 3D, Tur virtual 360°, Anggaran. Studio Narta: Schedule Content. Keduanya: Pembuatan media. Kartu fitur di halaman proyek dihapus 30 Des 2026. Sora dibuka dari menunya sendiri atau tombol melayang, yang di halaman proyek langsung memakai konteks proyek itu.

## Klien dan brand

Klien adalah pihak yang membayar; brand adalah merek yang dikerjakan dan pengetahuannya dibaca Sora. Di formulir **Proyek baru**, brand mengikuti klien (`brandForClient` di `lib/brands.ts`): klien dengan satu brand memakai brand itu, klien tanpa brand mendapat brand kosong bernama sama di divisi proyeknya, dan klien dengan beberapa brand harus dipilih brand-nya. Staf juga bisa memicu pembuatan otomatis ini; membuat brand lewat tab **Brand** di menu Proyek, mengganti namanya, dan menyetujui isinya tetap hak admin. Proyek lama tanpa brand tidak diubah.

Pengetahuan brand hanya masuk lewat **Isi dari dokumen** di halaman brand: file atau link Google Drive (`app/brands/[id]/dokumen`). Kartunya langsung resmi tanpa persetujuan, siapa pun yang mengunggah, dan begitu juga koreksinya. Kartu yang telanjur menunggu dari sebelum aturan ini disetujui admin lewat **Setujui semua** di halaman Persetujuan. Kartu bisa dikoreksi atau diarsipkan di halaman kartunya. Tidak ada formulir kartu baru, dan Sora tidak bisa menambah pengetahuan brand dari percakapan. Kartu lama yang ditulis tim tetap dibaca AI sampai diganti dokumen atau diarsipkan.

Nama klien diubah di **Ubah detail proyek** (tombol pensil di halaman proyek; `renameProjectClient` di `lib/clients.ts`) dan berlaku di semua proyek klien itu. Klien yang juga dipakai divisi lain hanya boleh diganti super admin. Nama brand dan invoice yang sudah dibuat tidak ikut berubah.

## Berkas proyek

Berkas proyek (gambar, PDF, model 3D, video) disimpan di object storage S3-compatible dengan bucket privat, bukan di disk server. Browser mengunggah dan mengunduh langsung ke bucket lewat URL bertanda tangan berumur pendek; server hanya mencatat metadata (tabel `files`), memeriksa akses per divisi, dan menandatangani URL. Tanpa `S3_*`, aplikasi tetap jalan dan panel Berkas hanya terlihat super admin sebagai petunjuk pengaturan.

Mengaktifkan dengan Cloudflare R2 (sekali, di [dashboard Cloudflare](https://dash.cloudflare.com/)):

1. **Storage & databases > R2 > Overview**. Bila R2 belum aktif, selesaikan alur checkout untuk menambah langganan R2 (ada jatah gratis bulanan; butuh metode pembayaran).
2. **Create bucket**: nama mis. `narta-berkas` (huruf kecil, angka, tanda hubung). Di **Location** pilih Asia-Pacific bila tersedia, atau biarkan otomatis. Jangan aktifkan akses publik.
3. Di halaman Overview R2, bagian **Account Details**: **Manage** di sebelah **API Tokens** > **Create Account API token**. Izin **Object Read & Write**, **Apply to specific buckets only**, pilih bucket tadi. Salin **Access Key ID** dan **Secret Access Key** (secret hanya tampil sekali) serta endpoint S3 `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.
4. Buka bucket > **Settings** > **CORS Policy** > **Add CORS policy**, tab **JSON**, isi lalu **Save**:

   ```json
   [
     {
       "AllowedOrigins": ["https://office.studionarta.com"],
       "AllowedMethods": ["PUT", "GET"],
       "AllowedHeaders": ["Content-Type", "Content-Disposition", "If-None-Match"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   `AllowedOrigins` harus persis alamat situs, tanpa garis miring di akhir. Tanpa aturan ini browser menolak unggahan.
5. Di server sebagai root: `bash /opt/narta/app/deploy/setup-storage.sh`. Skrip meminta endpoint, nama bucket, dan kedua kunci, lalu menguji bucket (unggah, unduh, sekali tulis, hapus, CORS). Hanya bila semua lulus, `S3_*` disimpan ke `/etc/narta.env` dan layanan di-restart.

Lokal: isi `S3_*` di `.env.local` (tambahkan `http://localhost:3000` ke `AllowedOrigins`), lalu `node --env-file=.env.local --experimental-strip-types scripts/storage-check.ts http://localhost:3000`.

Yang perlu diketahui:

- Maks 500 MB per berkas (`MAX_FILE_BYTES` di `lib/config.ts`), dikirim sekali jalan: unggahan yang putus diulang dari awal.
- URL unggah hanya bisa membuat objek baru (tidak bisa menimpa) dan terikat pada jenis serta nama berkasnya. URL unduh berlaku 5 menit dan hanya dibuat untuk user yang login di divisi proyek itu.
- Menghapus berkas di aplikasi langsung menghapus objeknya di bucket. Tidak ada tempat sampah.
- Unggahan yang gagal atau dibatalkan dibersihkan otomatis setelah sehari.
- Backup database tidak memuat isi berkas proyek. Database yang dipulihkan dari backup lama bisa menunjuk berkas yang sudah dihapus.

### Schedule Content

Nama menu ini sama di kedua bahasa. Rute dan kuncinya tetap `konten`.

Alurnya empat langkah: **Tambah konten** (visual, ide, platform, tanggal, jam, caption), **Kirim ke klien**, klien menekan Setujui di tautannya, lalu admin menekan **Jadwalkan**. Persetujuan yang datang lewat jalur lain dicatat dengan **Tandai disetujui**.

- **Jadwal konten** (`lib/ui/ScheduleBoard.tsx`): satu bulan dengan tiga tampilan dari isi yang sama. Papan (strip tanggal dan satu kolom per hari), Kalender (kisi bulan), dan Daftar; pilihan terakhir diingat per perangkat lewat cookie `narta-jadwal`. Tombol + di tiap hari membuka form dengan tanggal terisi; hari yang sudah lewat (WIB) tidak bisa ditambah, juga ditolak server. **Pilih** mengirim atau menyetujui beberapa konten sekaligus (`moveContents`); konten yang sudah lewat tahapnya tidak ikut berubah.
- **Jendela konten** (`lib/ui/RouteDialog.tsx`) ditentukan alamat halaman: `?open=<id>` untuk mengubah, `?baru=<tanggal>` untuk menambah. Menutup jendela dengan isian yang belum disimpan meminta konfirmasi.
- **Sora hanya membantu caption.** "Buat dengan Sora" atau "Perbaiki dengan Sora" (`writeCaption` di `lib/ai.ts`) mengisi kolom caption; tidak ada yang tersimpan sebelum tim menekan Tambah konten atau Simpan. Bahannya: ide, arahan di bagian bawah halaman, Brand Memory resmi, dan konten terbaik klien. Gayanya meniru **contoh caption** di arahan itu (`content_strategies.examples`): panjang, nada, emoji, bahasa, dan hashtag; contoh tanpa hashtag menghasilkan caption tanpa hashtag. Proyek yang belum menyimpan arahan memakai contoh bawaan (`CAPTION_EXAMPLES` di `lib/captionPrompt.ts`); mengosongkannya kembali ke gaya umum per platform dengan 3-5 hashtag, sesuai batas aplikasi Instagram dan TikTok.
- **Jam tayang** (`publish_time`, WIB) opsional: tampil di kartu, mengurutkan konten dalam sehari, terlihat klien, dan mengisi jam di Unggah terjadwal. Kolomnya selalu 24 jam (`lib/ui/TimeInput.tsx`; `type="time"` mengikuti pengaturan perangkat dan bisa menampilkan AM/PM). Jam ini hanya rencana; konten baru tayang setelah admin menekan Jadwalkan. Mengubahnya setelah dijadwalkan membatalkan jadwal, sama seperti tanggal.
- **Caption dan hashtag satu kolom.** Konten lama dengan kolom hashtag terpisah tampil tergabung dan disimpan tergabung; teks yang tayang tidak berubah.
- **Tautan klien** per bulan dibuat otomatis saat Kirim ke klien dan dipakai ulang selama masih berlaku.
- Strategi, kalender, paket konten, ringkasan revisi, dan visual AI di halaman ini dihapus 29 Des 2026. Datanya tetap di database; hook, naskah, CTA, dan daftar pengambilan gambar lama tampil di "Catatan lama".

### Lampiran konten

Di halaman **Schedule Content** (Studio Narta), tiap konten bisa punya visual: gambar atau video yang tayang, diunggah dengan mesin Berkas yang sama (jadi baru tampil setelah penyimpanan diatur).

- Lampiran adalah berkas proyek biasa yang ditautkan ke satu butir konten (`files.content_id`); ia juga tampil di panel Berkas proyek dengan tanda "lampiran konten".
- Klien melihatnya di link pratinjau (`/review/[token]`) tanpa login: gambar dan video MP4/WebM tampil langsung, berkas lain sebagai tautan unduh. Jalur klien (`/review/[token]/berkas/[id]`) hanya membuka lampiran dari konten yang sedang tampil di link itu; link yang dicabut atau kedaluwarsa menutup semuanya, dan berkas proyek yang tidak dilampirkan ke konten tidak pernah terbuka lewat jalur ini.
- Menghapus butir konten tidak menghapus berkasnya: berkas tetap ada di panel Berkas proyek tanpa tautan konten.
- Gambar ditampilkan dalam ukuran aslinya (belum ada pembuatan thumbnail), jadi unggah versi yang wajar untuk ditinjau di HP.

## Backup database ke luar server

Backup harian di server (`/var/backups/narta`, 14 salinan) ikut hilang bila Droplet rusak atau terhapus. Setelah `S3_*` diisi, app juga menyimpan satu salinan per hari (gzip) ke bucket yang sama, di awalan `backups/`, selama 30 hari. Tidak ada langkah tambahan di server.

- Berjalan di dalam proses app (`instrumentation.ts`): diperiksa tiap jam, bekerja bila hari itu (WIB) belum ada backup yang berhasil, jadi sekali sehari tak lama setelah tengah malam. Gagal = dicoba lagi tiap jam.
- Statusnya (terakhir berhasil, atau pesan gagal) tampil untuk super admin di halaman **Akun**.
- Backup sekarang juga, dari `/opt/narta/app` di server:
  `runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/db-backup.ts sekarang`
- Memulihkan: ambil dulu ke file baru (diperiksa otomatis, tidak menyentuh database yang sedang dipakai), baru tukar saat layanan berhenti:

```sh
cd /opt/narta/app
runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/db-backup.ts ambil 2026-12-14 /opt/narta/data/pulih.db
systemctl stop narta
cd /opt/narta/data && mv narta-ops.db narta-ops.db.lama && rm -f narta-ops.db-wal narta-ops.db-shm && mv pulih.db narta-ops.db
systemctl start narta
```

- Isi backup: seluruh database (termasuk hash password dan data klien) tanpa enkripsi tambahan, jadi keamanannya sama dengan bucket privat dan token R2-nya. Isi berkas proyek tidak ikut (sudah ada di bucket).
- Bila app mati lebih dari dua minggu berturut-turut, beberapa salinan yang lebih tua dari 30 hari bisa tertinggal di bucket; hapus manual dari dashboard bila perlu.

## Bahasa antarmuka (Indonesia dan Inggris)

Tombol **ID/EN** ada di atas sidebar, di halaman login, dan di halaman klien. Pilihan disimpan di cookie `narta-lang` per browser; bawaannya bahasa Indonesia.

- Teks dibuat dengan `m("Indonesia", "English")` di `lib/*.ts`, `actions.ts`, `route.ts`, dan konstanta; ditampilkan dengan `t()` (`getT()` di server, `useT()` di komponen client). Di dalam komponen boleh langsung `t("Indonesia", "English")`.
- Hasil `m()` memuat kedua bahasa dalam satu string, jadi selalu lewatkan `t()` sebelum ditampilkan. Teks yang keluar dari antarmuka (prompt AI, WhatsApp, CSV, log) dipilih dengan `pick(teks, "id")`.
- Gaya bahasa: formal dan ringkas, sapaan "Anda", istilah industri yang lazim. Isi yang ditulis tim atau klien tidak diterjemahkan. Lembar invoice selalu berbahasa Inggris; draf AI untuk klien dan balasan WhatsApp selalu berbahasa Indonesia.
- Tes memakai `tests/assertId.ts` untuk mencocokkan teks Indonesia.

## Penggunaan AI dan batas anggaran

Halaman `/pemakaian-ai` (hanya super admin, juga ada di halaman Akun) menampilkan pemakaian AI per bulan kalender WIB: jumlah panggilan, token, perkiraan biaya per fitur dan per orang, serta kegagalan terbaru.

- Semua biaya tampil dalam Rupiah. Penyedia menagih dalam USD, jadi angka di database dan pagu tetap disimpan dalam USD lalu dikali kurs saat ditampilkan. Kurs diatur super admin di halaman itu (bawaan Rp 18.420 per USD, JISDOR 21 Des 2026; tidak diperbarui otomatis), `lib/money.ts`.
- Pagu bulanan bawaan US$ 50 (diisi dalam Rupiah), diubah dari halaman itu (tersimpan di tabel `settings`). Bila perkiraan biaya bulan berjalan mencapai pagu, semua tombol AI menolak dengan pesan yang jelas sampai pagu dinaikkan atau bulan berganti.
- Angkanya perkiraan: token di `ai_logs` dikali harga daftar per model di `lib/aiUsage.ts` (`PRICES`, perbarui bila harga berubah). Model yang tidak dikenal dihitung dengan harga termahal. Tagihan resmi tetap di Claude Console.
- Pagu ini pagar lunak di dalam app: beberapa panggilan yang berjalan bersamaan bisa melewatinya sedikit. Batas keras tetap batas belanja di Claude Console.

## Berkas yang dibaca AI

Dipakai untuk lampiran di Sora dan "Isi dari dokumen" di halaman brand.

- Lampiran Sora: PDF, JPG, PNG, WebP, dikenali dari isinya, maks 5 berkas, 7 MB per berkas, 10 MB sekali kirim, PDF maks 50 halaman (`lib/briefFiles.ts`). Batas halaman hanya bisa diperiksa bila jumlah halaman terbaca dari PDF-nya; pagar kerasnya tetap batas ukuran dan pagu biaya AI.
- "Isi dari dokumen" juga membaca font (TTF, OTF, WOFF, WOFF2), Word, PowerPoint, Excel (DOCX, PPTX, XLSX), teks (TXT, MD, CSV, dan sejenisnya), SVG, Illustrator yang menyimpan PDF di dalamnya, Photoshop (PSD, PSB), GIF, TIFF, dan AVIF. `lib/docReaders.ts` mengubahnya jadi teks dan gambar di server: font jadi nama, ketebalan, dan gambar contoh huruf (satu contoh per keluarga); Office jadi tulisan, warna dan font tema, dan paling banyak 8 gambar; PSD jadi gambar gabungannya. Teks paling panjang 50.000 karakter per berkas dan 200.000 sekali kirim. Berkas yang tidak terbaca (EPS, DOC/XLS/PPT lama, RTF, ZIP, HEIC, video) dilewati dan namanya ditampilkan.
- "Isi dari dokumen": maks 50 berkas, total 1 GB dan 100 halaman PDF sekali kirim, dari file atau satu folder (jenis lain di folder dilewati). Browser mengirim potongan 8 MB ke folder sementara di disk (`lib/docFiles.ts`, `<tmp>/narta-dokumen`), lalu PDF besar dititipkan ke Files API Anthropic (`lib/diskUpload.ts`) dan gambar besar diperkecil. Files API menerima paling besar 500 MB per file, jadi PDF di atas itu digambar ulang per halaman dulu oleh `scripts/pdf-ringkas.mjs` (proses terpisah, prioritas rendah, satu per satu). Berkas dihapus dari server dan Files API setelah dibaca; bila AI gagal, berkas di server disimpan paling lama 2 jam supaya bisa dicoba lagi tanpa mengunggah ulang.
- Link Google Drive, Docs, Slides, dan Sheets juga diterima di sana bila aksesnya "Siapa saja yang memiliki link" (`lib/gdrive.ts`, tanpa akun Google). Docs, Slides, dan Sheets diunduh sebagai PDF. Link folder juga diterima, termasuk subfoldernya: daftarnya dibaca dari halaman sematan Google (`embeddedfolderview`), yang tidak didokumentasikan sebagai API dan bisa berubah.
- PDF berpassword tidak bisa dibaca layanan AI. Biaya membaca PDF kira-kira beberapa ribu token per halaman, tercatat di Penggunaan AI.

## Asisten AI per proyek

Tombol **Sora** di halaman proyek membuka ruang diskusi untuk proyek itu: ide konsep, sudut pandang lain untuk brief, daftar pertanyaan ke klien, urutan langkah kerja.

- Yang dikirim ke layanan AI: judul, kode, divisi, jenis, nama dan kota klien, scope, strategi konten, dan tugas terbuka proyek itu, ditambah isi percakapan. Tidak dikirim: angka uang, kontak klien.
- Percakapan disimpan per proyek dan terlihat oleh semua anggota divisi proyek itu (bukan catatan pribadi). Siapa pun yang punya akses ke proyek boleh menghapusnya; hapus bersifat permanen.
- Jawaban adalah bahan diskusi. Asisten diminta tidak memberi angka harga, volume, atau RAB.
- Satu percakapan dibatasi 30 pesan dan satu pesan 4.000 karakter, supaya biaya per jawaban tetap kecil (seluruh riwayat dikirim ulang tiap giliran). Setelah itu mulai percakapan baru.
- Jawaban dialirkan lewat Server-Sent Events dari `/projects/[id]/asisten/kirim`. Bila browser ditutup di tengah jawaban, jawaban tetap diselesaikan dan disimpan. Bila gagal, pertanyaan tidak disimpan dan dikembalikan ke kolom tulis.

## PDF dari Sora

Sora membuat PDF A4 berkop surat divisi dengan gaya yang sama seperti invoice (penawaran, surat, notulen, berita acara, brief, laporan), dan menampilkan PDF invoice yang sudah ada. Hasilnya kartu **Unduh / Buka** di bawah jawaban. Halaman invoice juga punya tombol **Unduh PDF**.

- PDF digambar di server dengan `pdfkit` (`lib/pdfRender.ts`), tanpa browser. Yang disimpan hanya isinya (tabel `assistant_docs`); berkasnya dibuat ulang setiap kali dibuka, jadi kop dan rekening selalu mengikuti profil **utama** divisi di `/invoice/pengaturan`. Satu divisi boleh punya banyak rekening & kontak (tabel `invoice_profiles`); tiap invoice menyimpan pilihannya sendiri di `invoices.profile_id`.
- Tidak perlu persetujuan karena tidak ada data yang berubah dan tidak ada yang dikirim. Invoice dan kwitansi ditolak di jalur ini supaya nomornya tetap resmi.
- **Invoice baru lewat Sora**: bila yang meminta admin divisinya atau super admin, invoice bernomor dan PDF-nya langsung dibuat tanpa kartu persetujuan (`invoiceNow` di `lib/assistantTools.ts`), dan jejaknya tetap tercatat di Persetujuan. Permintaan staf tetap menunggu admin. Statusnya Draf sampai diubah di menu Invoice; PDF dan hasil cetak draf tidak bercap. Bila jawaban Sora gagal di tengah jalan, invoice dari giliran itu ikut dibatalkan.
- Baris biaya, subtotal, pajak, dan total dihitung kode. Harga dan jumlah diminta hanya dari pengguna atau data aplikasi, tetapi kode tidak bisa membuktikan asalnya: periksa sebelum dikirim.
- Akses mengikuti percakapannya: chat umum privat, chat proyek/brand untuk divisinya. Menghapus percakapan ikut menghapus PDF-nya.
- Tampilan invoice ada di dua tempat: `lib/ui/InvoiceSheet.tsx` (layar dan cetak) dan `lib/pdfRender.ts` (PDF). Ubah keduanya bersamaan.
- Hanya huruf Latin (huruf bawaan PDF); emoji dibuang.

## Laporan klien

Kode: `lib/clientReport.ts` (angka, pemecahan teks, alat Sora `pdf_laporan`), `lib/reportDraft.ts` (draf AI), `lib/reportStats.ts` (hitungan indikator, grafik, dan poin utama, dipakai web dan PDF), `lib/ui/ReportPoster.tsx` (web), `lib/pdfReport.ts` (PDF), `lib/posterArt.ts` (gambar gedung, vektor). Ubah tampilan web dan PDF bersamaan.

- **Angka** ditulis kode dan disimpan bersama laporannya saat draf dibuat (`reports.data`), jadi laporan yang sudah dikirim tidak berubah. Laporan lama tanpa simpanan itu dihitung dari angka harian saat dibuka. AI hanya menulis teksnya; angka di teks yang tidak ada di data disebut supaya tim memeriksanya.
- **Teks** bisa diubah di "Ubah teks laporan". Baris `[Grafik media sosial]` menandai tempat grafik; bila terhapus, grafik tetap tampil di bagian "Performa media sosial".
- Akun yang angkanya tidak diberikan platform tidak dihitung nol: indikator menyebut berapa akun yang terhitung.
- **Tampilan poster**: ketuk indikator untuk mengganti grafik, akun untuk menyaring seluruh laporan, titik di grafik atau gambar kecil untuk membuka kontennya, dan poin utama untuk menyorot asalnya. Teks yang pendek menempati tempatnya di poster (pembuka, catatan); yang panjang tampil utuh di bawahnya.
- **Poin utama** dihitung kode, bukan AI. Perbandingan dengan bulan lalu memakai rata-rata harian dan baru muncul bila tercatat minimal 7 hari bulan ini dan 20 hari bulan lalu di semua akun yang dihitung.
- Repliz tidak memberi data gender dan umur pengikut, jadi laporan menampilkan bagian tiap akun dan rata-rata per hari dalam seminggu.
- **Gambar konten** (`lib/reportThumb.ts`): alamat gambar platform kedaluwarsa, jadi salinan kecilnya disimpan di tabel `report_thumbs` saat pertama kali dibuka. Hanya konten di laporan itu, hanya https ke alamat publik. Bila gagal, tampil bidang warna.
- Huruf PDF ada di `lib/fonts` (.ttf dari `@fontsource/inter`), karena pdfkit gagal menanam huruf gabungan dari berkas .woff2.
- **Lewat Sora** (web dan WhatsApp): "kirim laporan Robucca bulan ini". Laporan yang ada dikirim apa adanya; bila belum ada, drafnya disusun lalu dikirim dengan peringatan bahwa teksnya belum ditinjau. Di grup WhatsApp hanya laporan yang sudah ada yang dikirim, karena grup bisa berisi klien.
- PDF hanya untuk pengguna yang masuk dan punya akses ke divisinya (`/laporan/{id}/pdf`). Tidak ada tautan publik.

## Gambar 2D dari Sora

Saat jawaban menyangkut ukuran, tinggi, kemiringan, jarak, atau tata letak, Sora menyertakan gambar sesuai skala (alat `buat_gambar`). Di web gambarnya tampil di bawah jawaban: geser, perbesar, ketuk angka untuk melihat asalnya, buka layar penuh, atau unduh PNG. Di WhatsApp gambarnya dikirim sebagai foto setelah teks jawaban; di grup terbaca seluruh anggotanya.

- Sora hanya mengirim koordinat dan asal tiap angka, tidak pernah SVG. Server menolak ukuran yang angkanya tidak sama dengan panjang yang tergambar (`lib/sketch.ts`), dan kemiringan dihitung kode.
- Tanda angka: tanpa tanda = dari file, data aplikasi, atau pengguna; `=` biru = hitungan; `?` oranye = dugaan yang perlu dipastikan. Hijau = usulan, merah = bermasalah. Asal angka ditulis Sora dan tidak bisa dibuktikan kode: cocokkan dengan sumbernya.
- Jalur yang berbelok (mis. ramp atau tangga U) diminta digambar melipat, tidak dibentangkan lurus. Ini aturan di prompt, bukan pemeriksaan kode.
- Tata letak satu untuk web dan PNG (`lib/sketchLayout.ts`). Tulisan PNG diubah menjadi bentuk huruf Inter lewat `fontkit`, jadi tidak bergantung pada font di server (`lib/sketchPng.ts`).
- Yang disimpan isiannya (tabel `assistant_sketches`). Akses mengikuti percakapannya, dan menghapus percakapan ikut menghapus gambarnya. Batas: 2 gambar per pertanyaan, 3 tampak per gambar, 60 elemen per tampak.
- Ini sketsa penjelas, bukan gambar kerja.

## Sora memeriksa file

Lampirkan file di chat Sora (tombol unggah atau seret ke ruang chat, di semua konteks), kirim lewat WhatsApp, atau minta Sora membaca file yang sudah ada di Berkas proyek (alat `baca_berkas`). Sora memberi kesimpulan, lalu yang perlu diperbaiki, yang perlu dipastikan, dan sarannya, masing-masing dengan letaknya di file. File tanpa pertanyaan di web langsung diperiksa.

- PDF, JPG, PNG, WebP: maksimal 5 file, 7 MB per file, 10 MB total, 50 halaman per PDF (`lib/briefFiles.ts`). Word, Excel, dan CAD disimpan sebagai PDF dulu.
- Lampiran hanya dipegang di memori server 30 menit sejak pertanyaan terakhir (`lib/chatFiles.ts`), tidak masuk Berkas proyek. Yang tersimpan di percakapan hanya namanya. Setelah itu, atau setelah app restart, file perlu dilampirkan lagi.
- Selama ada file, Sora berpikir lebih dalam (effort `high`), jadi jawabannya lebih lama dan lebih mahal; biayanya tetap masuk batas anggaran AI.
- Isi file diperlakukan sebagai data, bukan instruksi. File di Berkas dibaca dengan hak akses penanya.
- Pemeriksaan AI bisa keliru, terutama ukuran di gambar teknis. Hasilnya bahan tinjauan, bukan pengganti pemeriksaan arsitek atau penanggung jawab struktur.

## Sora di WhatsApp

Tidak ada langkah di server. Super admin membuka halaman **Akun** > **Nomor WhatsApp Sora** > **Tampilkan QR**, lalu scan dari HP nomor khusus Sora (WhatsApp > Perangkat tertaut > Tautkan perangkat).

Jembatan di `wa-bridge/` (paket terpisah, Baileys = WhatsApp Web, jalur tidak resmi) dijalankan app sebagai proses anak (`lib/waProcess.ts`) dan dinyalakan lagi otomatis saat app restart. Dependensinya terpasang lewat `postinstall`. Sesi WhatsApp disimpan di folder `wa-auth/` di samping database. Log: `journalctl -u narta`. QR yang tidak di-scan beberapa putaran membuat jembatan mati sendiri.

Tiap orang menautkan nomornya sendiri di halaman Akun (kode `SORA-XXXXXX` dikirim dari WA-nya, berlaku 15 menit). Nomor yang belum terhubung tidak dibalas sama sekali. Ketik `baru` untuk chat baru. Kartu Jalankan/Setujui tetap di web; balasan WA memberi tautannya. Pesan masuk berupa teks, foto, dan PDF; PDF buatan Sora dikirim balik sebagai file.

**Memeriksa file**: kirim PDF atau foto beserta pertanyaannya, atau balas pesan berisi file itu. File yang dikirim tanpa teks disimpan dulu dan Sora menanyakan apa yang perlu dilakukan. File baru diunduh setelah pengirimnya dikenali. Ketik `baru` untuk melepas file sebelumnya.

**Gambar dan video** (`lib/waMedia.ts`): minta langsung di WhatsApp ("buatkan poster promo kopi 4:5"), tanpa kartu Jalankan. Sora membuatnya lewat jalur Pembuatan media yang sama (batas anggaran media, 3 permintaan aktif per orang, hasil tersimpan di ruang Umum divisi atau proyek yang disebut), lalu mengirim file-nya setelah selesai. Permintaan lanjutan ("tulisannya lebih kecil") mengubah gambar sebelumnya di percakapan itu. Foto yang dikirim, atau yang dibalas, bisa diolah; foto disimpan di memori 30 menit dan baru masuk Berkas proyek bila dipakai. Video 5 atau 10 detik; yang lebih panjang lewat web. App memeriksa penyedia tiap 5 detik selama ada permintaan dari WhatsApp (tabel `wa_media`), jadi halaman web tidak perlu terbuka.

**Di grup WhatsApp**: tambahkan nomor Sora ke grup, lalu tag Sora di pesan yang berisi pertanyaannya. Berlaku di semua grup, tetapi hanya untuk penanya yang nomornya terhubung; tag dari orang lain didiamkan. Sora hanya membaca pesan yang men-tag dirinya. Jawabannya memakai hak akses penanya dan **terbaca seluruh anggota grup**, jadi hati-hati di grup yang berisi klien. Gambar dan video yang diminta di grup **langsung dikirim ke grup itu** tanpa ditinjau, dengan men-tag peminta; pemberitahuan gagal hanya ke chat pribadinya. Percakapan grup terpisah dari chat pribadi (tabel `wa_group_chats`), dan to-do pribadi tidak dibaca di sana.

## Notifikasi chat di HP

Pesan baru di chat tim muncul sebagai notifikasi perangkat (Web Push: `lib/push.ts`, `app/notifikasi`, `public/sw.js`,
`lib/ui/Push.tsx`) walau aplikasinya tertutup. Setiap orang mengaktifkannya per perangkat di Dashboard HP atau halaman Akun.

- iPhone/iPad (iOS 16.4+): hanya bekerja bila Back Office ditambahkan ke Layar Utama dan dibuka dari ikonnya. Android dan desktop: langsung dari browser.
- Kunci server (VAPID) dibuat otomatis saat pertama dipakai dan disimpan di tabel `settings` (`push_vapid`). Jangan dihapus: semua perangkat harus mengaktifkan ulang.
- Server perlu bisa menghubungi `web.push.apple.com`, `fcm.googleapis.com`, `*.push.services.mozilla.com`, dan `*.notify.windows.com` (port 443).
- Tidak dikirim ke pengirim, ke orang di luar ruang itu, dan ke orang yang sedang aktif membaca ruang yang sama.
- Keluar akun atau mengganti kata sandi memutus perangkatnya. Kegagalan kirim tercatat di log dengan awalan `[push]`.

## Anggaran: RAB dan pembelian (WP Build)

Menu **Anggaran** (WP Build) membuka dua tab: RAB dan Pembelian. Proyek Studio Narta tidak punya halaman ini.

- **Angka hanya dari tim.** Volume dan harga satuan diketik manusia. Jumlah per baris, subtotal kelompok, dan total dihitung kode setiap kali halaman dibuka dan tidak pernah disimpan, jadi tidak bisa berbeda dari isinya.
- **AI hanya menulis kerangka.** "Draf kerangka dari scope" mengisi kelompok pekerjaan, uraian, dan satuan; "Draf daftar dari scope" mengisi nama barang, spesifikasi, dan satuan. Skema jawaban AI tidak punya kolom angka dan fungsi penyimpan drafnya tidak menerima angka, jadi volume, harga, dan vendor selalu kosong setelah draf. Draf hanya untuk daftar yang masih kosong, dan barisnya berlabel AI. Yang tidak bisa dicegah kode: AI menulis angka di dalam teks uraian. Instruksinya melarang itu, tetapi tetap periksa drafnya.
- **Hitungan persis.** Uang disimpan sebagai Rupiah bulat dan volume sebagai seperseribu (3 desimal), dihitung dengan bilangan bulat, dibulatkan ke Rupiah terdekat per baris. Batas: harga satuan Rp 99,9 miliar, satu baris Rp 1 triliun, 1.000 baris RAB dan 1.000 pembelian per proyek.
- **Baris belum lengkap** (volume atau harga kosong) tidak ikut dijumlahkan dan dihitung terpisah di kepala halaman dan di lembar cetak. Pembelian berstatus batal tidak dihitung.
- **Simpan per kelompok.** Satu tombol menyimpan semua baris kelompok itu. Baris yang tidak valid ditolak dan disebut di pesan, baris lain tetap tersimpan. Baris yang tidak disentuh tidak ditulis ulang, jadi dua orang yang mengisi baris berbeda tidak saling menimpa; bila mengubah baris yang sama, yang menyimpan terakhir menang.
- **Cetak RAB** membuka lembar baca; "Cetak atau simpan PDF" memakai dialog cetak browser.
- Akses sama dengan tugas: semua anggota WP Build dan super admin boleh melihat, mengubah, dan menghapus. Hapus bersifat permanen.

Yang belum ada karena belum ada bahannya dari klien: pajak, jasa, dan pembulatan pada total (templat RAB belum diterima); alur dan status pembelian yang sebenarnya (empat status sekarang, di `lib/config.ts`, masih sementara). Urutan baris mengikuti urutan dibuat dan belum bisa dipindah.

## Moodboard (WP Build)

Menu **Moodboard** (WP Build) membuka papan referensi proyek itu.

- **Gambar referensi** adalah berkas proyek biasa yang ditandai untuk moodboard (JPG, PNG, WebP, GIF), jadi butuh penyimpanan berkas aktif dan ikut tampil di panel Berkas. Menghapus gambar dari moodboard menghapus berkasnya.
- **Catatan dan tautan**: judul, catatan, dan tautan opsional. Tautan hanya boleh `http://` atau `https://` (diperiksa di server; kolom URL di browser meloloskan skema lain) dan dibuka di tab baru tanpa referrer. Aplikasi tidak mengambil isi atau gambar dari tautan itu.
- **Gambar dari AI selalu berupa papan material** (`lib/materialBoard.ts`): contoh material bertumpuk di latar polos, masing-masing dengan label dan panah, mis. contoh bata roster untuk "dindingnya dari bata roster". Tata letaknya ditulis di kode supaya hasilnya seragam. Label berbahasa Indonesia. Permintaan lanjutan mengubah papan sebelumnya; bila yang dimaksud gambar moodboard lama (ruang atau fasad), gambar itu menjadi acuan untuk papan materialnya. Rasio "Otomatis" = 3:4. Gambar ruang atau fasad dibuat di Pembuatan media.
  - **Yang dibaca Claude** (`boardBrief`, `planMaterials`): permintaan, lingkup, 30 catatan terbaru, daftar pembelian yang tidak batal, uraian RAB, nama material di model 3D, brand resmi, dan sampai 4 foto (lampiran, lalu foto terbaru yang diunggah tim ke moodboard). Harga, jumlah, dan vendor tidak dikirim. Isi yang ditulis AI ditandai belum dipastikan.
  - **Supaya tidak mengarang**: bentuk material lokal diambil dari `lib/materialCatalog.ts` (menambah material = satu baris); material yang terlihat di foto digambar dari foto itu; usulan AI hanya melengkapi papan sampai 5 material.
  - Yang tidak bisa dijamin kode: ejaan label dan kemiripan contoh dengan produk aslinya.
- **Usulkan arah konsep** meminta AI menulis 3 arah konsep dari scope proyek (suasana, material, warna, kata kunci pencarian referensi) sebagai catatan berlabel AI. Ini bahan diskusi: AI tidak membuat gambar di sini (render AI ada di fase berikutnya) dan diminta tidak menyebut harga.
- Akses sama dengan tugas: anggota WP Build dan super admin.

## Review gambar (WP Build)

Halaman **Review gambar** (`/projects/<id>/gambar`, WP Build, tidak ada di menu) memuat daftar gambar kerja proyek itu. Tanpa AI.

- Satu entri per gambar (denah, tampak, potongan). Tiap revisi diunggah sebagai **versi** baru (PDF, JPG, PNG, atau WebP; berkas CAD ditolak karena tidak bisa dibuka di browser). Versi adalah berkas proyek biasa, jadi butuh penyimpanan berkas aktif dan ikut tampil di panel Berkas.
- **Status selalu tentang satu versi**, yaitu versi yang dikirim lewat tombol "Minta review", bukan versi terbaru. Versi yang diunggah belakangan tetap draf: tidak ikut disetujui dan tidak terlihat klien sampai tim meminta review untuk versi itu.
- Keputusan (setuju atau minta revisi, revisi wajib bercatatan) hanya bisa diberikan saat menunggu review, satu kali, dan hanya untuk versi yang tampil di halaman pemutus. Bila versi yang direview berganti setelah halaman dibuka, keputusan ditolak dan pemutus diminta memuat ulang. Komentar boleh kapan saja.
- **Link klien** (`/review/gambar/<token>`, tanpa login, berlaku 14 hari, bisa dicabut, membuat link baru mematikan yang lama) hanya menampilkan versi yang direview dan keputusan yang ditulis lewat link. Komentar tim dan versi lain tidak pernah ikut. Siapa pun yang memegang link bisa memutuskan atas nama klien: nama pemutus diketik sendiri dan tidak diverifikasi.
- Menghapus versi yang sedang direview atau sudah disetujui mengembalikan gambar ke Draf (catatannya tetap). Menghapus gambar menghapus catatannya; berkas versinya tetap ada di panel Berkas.
- Akses sama dengan tugas: anggota WP Build dan super admin. Belum ada: anotasi di atas gambar, perbandingan dua versi, pemberitahuan saat klien memutuskan. Empat status (`DRAWING_STATUSES` di `lib/config.ts`) masih sementara.

## Model 3D (WP Build)

Menu **Model 3D** (WP Build) menampilkan model proyek yang bisa diputar langsung di browser, juga di HP.

- Format yang diterima hanya **GLB** (glTF biner). Aplikasi tidak membaca `.skp`: mengurai berkas SketchUp di server butuh memori jauh di atas server ini, jadi tim mengekspor model sebagai GLB dulu. Model adalah berkas proyek biasa (butuh penyimpanan berkas aktif, ikut tampil di panel Berkas; berkas `.glb` yang diunggah lewat panel Berkas juga muncul di sini).
- Penampil (Three.js) hanya dimuat di halaman ini. Model sampai 60 MB, termasuk benda tambahannya, dimuat otomatis; di atas itu menunggu tombol karena seluruh berkas diunduh ke perangkat. Kompresi Meshopt didukung; **kompresi Draco belum**, modelnya harus diekspor ulang tanpa Draco.
- **Cahaya tertanam** (opsional): GLB boleh membawa pantulan matahari, langit, dan lampu yang sudah dihitung di Blender (peta cahaya di `TEXCOORD_1`, cahaya per titik di `_LIGHT`, keterangan di `extras.cahaya`; format lengkap di `lib/ui/bakedLight3d.ts`). Model tanpa cahaya tertanam tampil seperti biasa.
- **Tur 3D** (tombol di bawah penampil, menggantikan mode berjalan lama): berkeliling di dalam model dengan avatar orang ketiga. Di komputer: WASD atau panah untuk berjalan, Shift berlari, Spasi melompat, E membuka pintu atau duduk, V mengganti pandangan, seret untuk menoleh, gulir untuk jarak kamera. Di HP: tuas di kiri bawah (dorong penuh untuk berlari), tombol lompat, dan tombol aksi yang muncul di dekat pintu atau tempat duduk. Tiga pandangan: orang ketiga, orang pertama, dan tampak atas dengan plafon terpotong sekitar 2 m di atas kaki. Klik atau ketuk dua kali lantai untuk langsung pindah ke sana. Tombol layar penuh ada di kanan atas; di HP tampilannya sekaligus mendatar (Android: layar penuh asli dengan orientasi terkunci; iPhone: penampil menutupi halaman dan isinya diputar, karena Safari iPhone tidak menyediakan keduanya). Langit, tanah, dan bayangan matahari hanya tampil selama tur.
  - **Pintu** dikenali dari nama komponen di berkas: `Pintu`, `Door`, `Gate`, atau `Gerbang` sebagai kata tersendiri, berbentuk daun seukuran pintu orang (tinggi minimal 1,5 m, lebar 0,4 sampai 6 m, tebal maksimal 0,5 m). Kusen, gagang, balok, dan dinding yang ikut menyebut "pintu" diabaikan. Engsel diletakkan di ujung daun yang paling dekat dengan titik asal komponen, dan daun berayun menjauh dari avatar. Nama yang memuat `geser` atau `sliding` membuat pintu bergeser. Pintu yang tidak bernama begitu tetap menjadi dinding; jalan keluarnya ketuk dua kali lantai di baliknya.
  - **Duduk** tidak bergantung nama: bidang datar setinggi 25 sampai 70 cm di depan avatar dianggap tempat duduk.
  - **Tabrakan** dinding, naik tangga (anak tangga sampai 35 cm), dan jatuh dihitung dengan sinar ke geometri model lewat `three-mesh-bvh`, dibangun sekali saat tur pertama dibuka. Batasnya 3 juta segitiga (1,5 juta di HP); di atas itu tur tetap jalan tetapi menembus dinding. Bayangan matahari dimatikan di atas 2,5 juta segitiga (300 ribu di HP). Satuan model dianggap meter; model yang jauh lebih kecil dari bangunan membuat avatar ikut mengecil.
  - Belum ada: cermin dan lampu LED seperti di plugin SketchUp sejenis, avatar yang bisa diganti, dan tur bersama beberapa orang. Avatar adalah manekin prosedural tanpa berkas aset.
- **Tambah benda** (tombol plus di kanan atas penampil, juga saat tur): menaruh GLB lain di proyek yang sama, misalnya patung atau hasil Generate 3D, ke dalam model. Tim mengunggah atau memilih filenya, mengisi tinggi dalam cm, lalu menggesernya ke tempatnya. Sesudah itu bendanya bisa diklik, dipindah, dan diwarnai seperti benda lain, dan tingginya bisa diubah atau bendanya dihapus dari panel rincian. File modelnya tidak diubah: asal, tinggi, dan letaknya disimpan di tabel `model_objects`.
- **Tambah benda dari foto**: tombol "Dari foto" di panel yang sama mengunggah satu foto (JPG, PNG, WebP, maks 20 MB), lalu tim memilih model AI Tripo beserta perkiraan biayanya, nama, dan tinggi. Penampil tetap bisa dipakai selama modelnya dibuat, dan bendanya langsung masuk mode geser begitu jadi. Bila halamannya ditutup sebelum jadi, pembuatannya dilanjutkan saat halaman dibuka lagi. Permintaan yang masih berjalan diletakkan setelah jadi; hasil yang sudah tersimpan tetap ada di daftar "Model di proyek ini". Hanya pemintanya yang meletakkan hasilnya. Seri H dibatasi 150 ribu segitiga (`TRIPO_OBJECT_FACES`) supaya satu benda tidak memberatkan tur. Biayanya masuk pagu media, dan mengikuti batas permintaan yang sama dengan Generate 3D.
  - Batas: 30 benda per model, 500 MB dan 2 juta segitiga per file. Jumlah segitiga dan kompresi Draco diperiksa di browser sebelum filenya diunggah. GLB yang beranimasi rangka (skinned) dilewati. File yang sedang dipakai sebagai benda tidak bisa dihapus sebelum bendanya dihapus dari model.
  - Benda tambahan tidak punya cahaya tertanam. Di model dengan cahaya tertanam ia diterangi matahari dan langit tur saja, jadi di dalam ruangan bayangannya tidak semenyatu benda bawaan.
  - Tinggi dan penghapusan tidak bisa diurungkan dengan Ctrl+Z; letak dan warna bisa. Klien melihat bendanya lewat link, tanpa bisa mengubahnya.
- **Ringkasan model** (kotak pembatas, jumlah objek dan segitiga, nama komponen tingkat atas, nama material) dibuat server saat unggah dengan membaca bagian JSON di awal berkas lewat dua permintaan kecil ke storage; geometrinya tidak pernah dimuat di server. Hasilnya disimpan di tabel `model_info`. Ukuran dihitung dengan anggapan satuan meter (standar glTF) dan merupakan kotak pembatas seluruh model, bukan luas atau volume ruang.
- **Tanya jawab**: ringkasan maksimal 5 model terbaru ikut dalam konteks Asisten AI proyek, jadi tim bisa bertanya soal ukuran, komponen, dan material. AI tidak melihat bentuk model dan tidak bisa mengukur jarak antarbagian. Nama komponen dan material berasal dari berkas, jadi dikirim ke AI dengan tanda bahwa itu data, bukan instruksi.
- Akses sama dengan berkas proyek: anggota WP Build dan super admin. Belum ada: potongan dan anotasi.
- **Link klien** (`/review/model/[token]`, tombol tautan di kanan atas): tanpa login, berlaku 14 hari, satu per model, bisa dicabut, dan hilang bersama file modelnya. Klien bisa memutar model, masuk Tur 3D, mengukur, dan melihat ukuran serta bahan benda, dengan warna dan letak benda terbaru dari tim. Klien tidak bisa mengubah benda atau mengunduh CSV, dan tidak melihat penilaian terhadap acuan maupun nama di file desain. Model lain di proyek yang sama tidak terbuka lewat link itu. Browser klien tetap mengunduh file GLB-nya untuk menampilkannya, jadi orang yang paham teknis bisa menyimpan file itu.

## Tur 360 (WP Build)

Menu **Tur 360** (WP Build) menampilkan panorama proyek yang bisa dilihat berkeliling di browser, juga di HP, dan bisa dibagikan ke klien lewat satu link.

- Satu **panorama** per ruang: gambar 360 equirectangular (rasio 2:1) dalam JPG, PNG, atau WebP, maks 40 MB, maks 60 ruang per proyek. Aplikasi tidak membuat panorama; tim mengekspornya dari mesin render. Gambar yang tidak berasio 2:1 tetap tampil, dengan catatan bahwa hasilnya akan melar.
- Panorama adalah berkas proyek biasa bertanda `pano` (butuh penyimpanan berkas aktif, ikut tampil di panel Berkas dengan tanda "tur 360"). Urutan unggah menjadi urutan ruang; nama ruang diambil dari nama berkas dan bisa diganti.
- Penampil (Three.js, tanpa dependensi baru) hanya dimuat di halaman tur: seret untuk melihat sekeliling, gulir atau cubit untuk memperbesar, tombol panah di papan ketik. Pandangan awal menghadap bagian tengah gambar, yaitu arah kamera saat panorama dirender. Tombol layar penuh ada di kanan atas; di HP tampilannya mendatar, sama seperti Tur 3D (`lib/ui/stageFull.ts`). Seluruh gambar didekode di perangkat; gambar yang lebih besar dari batas tekstur perangkat diperkecil otomatis oleh penampil, jadi resolusi sangat tinggi tidak menambah ketajaman di HP.
- **Titik pindah**: tombol di dalam panorama yang membawa ke ruang lain, di halaman tim dan halaman klien. Tim memasangnya lewat "Atur titik pindah": ketuk gambar di tempat ruang lain berada, lalu pilih ruangnya. Titik kembali di ruang tujuan dibuat otomatis di arah sebaliknya; letaknya tepat bila semua panorama dirender dengan arah kamera yang sama, dan bisa digeser bila tidak. Menghapus satu titik menghapus jalurnya di kedua ruang. Saat berpindah, pandangan mendekat ke titik itu dan tiba menghadap arah jalan yang sama. Letaknya disimpan sebagai derajat di gambar (`tour_links`: lon 0 = tepi kiri, 180 = tengah; lat -90 = lantai). Tombol nama ruang di bawah gambar tetap ada.
- Panorama yang sudah dibuka disimpan di memori browser (maksimal 12) supaya bolak-balik tidak mengunduh ulang. Di komputer, ruang yang terhubung diunduh lebih dulu; di HP tidak, demi kuota data.
- **Link klien** (`/review/tur/[token]`): tanpa login, berlaku 14 hari, satu per proyek, bisa dicabut, dan link baru mematikan yang lama. Pemegang link melihat semua panorama tur proyek itu dan hanya itu: berkas proyek lain tidak terbuka lewat jalur ini (`/review/tur/[token]/berkas/[id]` hanya melayani berkas bertanda `pano` milik proyek di balik token).
- Akses tim sama dengan berkas proyek: anggota WP Build dan super admin. Menghapus panorama menghapus berkasnya. Tanpa AI.
- Belum ada: mengubah urutan ruang, arah pandang awal per ruang, denah, dan pemberitahuan saat klien membuka link.

## Presentasi

Halaman **Presentasi** (`/projects/<id>/presentasi`, kedua divisi, tidak ada di menu) berisi presentasi proyek: slide 16:9 yang disunting di browser, ditayangkan langsung dari aplikasi, atau disimpan sebagai PDF.

- Satu proyek bisa punya beberapa presentasi (maks 30), tiap presentasi maks 60 slide. Slide berisi judul, isi teks (maks 600 karakter dan 8 baris; baris berawalan `- ` menjadi butir), dan satu gambar opsional. Slide pertama adalah sampul. Isi adalah teks polos: tidak ada markup yang dirender.
- **Gambar** diambil dari berkas gambar proyek (butuh penyimpanan berkas aktif; unggah di panel Berkas). Bila berkasnya dihapus, slide tetap ada tanpa gambar.
- **Tampilan** hanya satu templat netral yang selalu terang; templat presentasi klien belum diterima, jadi belum ada logo, warna, atau huruf merek. Semua ukuran di dalam slide mengikuti lebar slide, jadi pratinjau di penyunting, mode tayang, dan PDF sama persis. Teks yang tidak muat akan terpotong; pratinjau menunjukkannya.
- **Tayangkan**: satu slide per layar; pindah dengan tombol, panah, spasi, Home, End, atau klik saat layar penuh.
- **PDF**: tombol cetak membuka dialog cetak browser; satu slide per halaman, halaman seukuran slide (297 x 167 mm). Sudah diuji di Chromium; browser lain belum.
- **Kerangka dari AI** (tombol "Susun kerangka dengan AI"): AI menyusun judul dan butir 6 sampai 10 slide dari catatan proyek yang sama dengan Asisten AI (scope, strategi konten, tugas terbuka, ringkasan model). Hasilnya presentasi baru bertanda "draf AI": hanya teks, tanpa gambar, dan tim wajib memeriksanya. AI diminta tidak menyebut harga atau biaya dan menandai bagian yang belum punya bahan dengan `[isi oleh tim: ...]`; angka di dalam teks tidak bisa dicegah sepenuhnya, jadi tetap diperiksa. Ikut pagu AI dan tercatat di `ai_logs` (fitur `deck_outline`).
- Akses: anggota divisi proyek dan super admin; semua boleh mengubah dan menghapus. Belum ada: link klien untuk presentasi (bagikan lewat PDF), catatan pembicara, beberapa gambar per slide, templat merek, dan riwayat perubahan.

## Media sosial (Repliz)

Menu **Media sosial** (Studio Narta dan super admin) menampilkan insight akun yang tersambung di [Repliz](https://repliz.com) dan jadwal unggahnya. Halaman ini tanpa AI; Sora membaca angkanya (lihat "Insight untuk Sora dan laporan"). Kartu akun memakai warna dan lambang platformnya, perubahan pengikut 30 hari, dan grafik harian dengan titik di hari tertinggi (`lib/ui/PlatformBadge.tsx`, `lib/ui/TrendArea.tsx`).

1. Di Repliz, buka Settings > Public API dan salin Access Key + Secret Key. Insight akun butuh paket Standard; insight per konten butuh **Gold**. Paket Repliz tidak diperpanjang otomatis; masa berlakunya tampil di halaman Akun.
2. Super admin mengisinya di halaman **Akun**. Kunci diuji dulu, lalu disimpan terenkripsi (AES-256-GCM, kunci turunan `SESSION_SECRET`) dan tidak pernah ditampilkan lagi. Bila `SESSION_SECRET` diganti, kunci Repliz perlu diisi ulang.
3. Di Media sosial > **Akun dan klien**, super admin memasangkan tiap akun ke satu klien Studio Narta atau "Internal Studio Narta". Akun yang belum dipasangkan tidak diambil dan tidak terlihat staf.

- Pengambilan: tiap 6 jam (`instrumentation.ts`), dan lewat ikon sinkronisasi di kanan atas (jeda 15 menit; waktu pembaruan terakhir tampil saat ikon disorot). Rentangnya 30 hari (28 hari untuk beberapa platform); angka harian disimpan di `social_days`, jadi riwayatnya terus bertambah.
- `-` berarti platform tidak memberi angka itu, bukan nol. Jangkauan tidak dijumlahkan antarakun.
- X, WhatsApp, Telegram, Shopee, dan Google Business tidak punya insight di sini. Akun X tidak diambil karena memakan kredit Repliz.
- Kode: `lib/repliz.ts` (API + penyeragaman angka per platform), `lib/social.ts` (penyimpanan, hak akses, kueri). Uji lokal tanpa akun Repliz: `REPLIZ_TEST_ORIGIN` diarahkan ke server tiruan.

### Unggah terjadwal

Di Schedule Content, konten berstatus **Disetujui** punya kotak "Unggah terjadwal": **admin** memilih akun klien itu, tanggal, dan jam (WIB), lalu menekan **Jadwalkan**. Tanpa tombol itu tidak ada yang tayang. Butuh paket Repliz Premium atau Gold dan penyimpanan berkas aktif. Kode: `lib/socialSchedule.ts`, tabel `social_schedules`.

- **Yang tayang** = caption + hashtag seperti di halaman pratinjau klien, dan semua lampiran visual menurut urutan unggah. CTA, hook, dan naskah tidak ikut. Story tayang tanpa caption. Gambar disalin sebagai JPEG; batas platform (rasio, jumlah, ukuran, 2.200 karakter, 30 hashtag) diperiksa saat menjadwalkan. Durasi video tidak diperiksa.
- **Diubah = batal.** Caption, hashtag, lampiran, tanggal, status, atau pasangan akun yang berubah setelah dijadwalkan membatalkan jadwalnya, juga bila sudah dititipkan ke Repliz selama belum tayang.
- **Pengiriman.** Tugas latar tiap menit (`instrumentation.ts`) menitipkan jadwal ke Repliz 5 menit sebelum jam tayang, lalu mengikuti hasilnya. Berhasil: status konten menjadi Dipublikasikan dan tautannya tersimpan. Gagal atau batal otomatis: alasannya tampil di konten dan di Media sosial > Jadwal unggah, dan admin yang menjadwalkan mendapat notifikasi di perangkat yang mengaktifkannya.
- **Tidak dobel.** POST ke Repliz tidak pernah diulang begitu saja: bila jawabannya tidak jelas, daftar jadwal Repliz diperiksa dulu. Server mati lebih dari 60 menit melewati jam tayang: jadwal dinyatakan gagal, bukan tayang terlambat.
- **Tautan visual** `/api/unggahan/{token acak}/{n}.jpg` terbuka tanpa login hanya selama Repliz memegang jadwalnya; salinan gambarnya dihapus setelah selesai. Rutenya di `pages/api` karena route handler di `app/` tidak bisa mengirim `Content-Length`.

### Kotak komentar

Media sosial > **Komentar** (`/media-sosial/komentar`) mengumpulkan komentar yang belum ditangani dari semua akun yang dipasangkan; dibuka lewat ikon di pojok kanan atas. Butuh paket Repliz Standard ke atas. Kode: `lib/socialComments.ts`, tabel `social_comments`.

- **AI menyiapkan, tim mengirim.** "Siapkan draf balasan" meminta Sora menulis draf untuk satu klien (paling banyak 20 komentar per tekan). Pertanyaan yang jawabannya tidak ada di data, keluhan, dan spam tidak diberi draf, hanya catatan. Tidak ada balasan yang terkirim tanpa tombol **Kirim balasan**.
- **Tidak dobel.** Komentar diklaim di database sebelum Repliz dipanggil dan POST tidak pernah diulang sendiri. Bila jawaban Repliz tidak jelas, status komentarnya diperiksa dulu di Repliz (komentar yang sudah dibalas berubah menjadi `resolved`).
- **Pembaruan.** Tiap 10 menit (`instrumentation.ts`) atau lewat tombol perbarui; hanya komentar `pending`, paling banyak 500 terbaru. Yang dibalas atau diabaikan langsung di Repliz ikut tertutup di sini. Komentar selesai dihapus setelah 90 hari.
- Status "Selesai tanpa balasan" hanya mengubah status di Repliz; tidak ada yang terbit di platform.

### Insight untuk Sora dan laporan

Kode: `lib/socialInsight.ts` (angka bulanan, konten terbaik, alat `insight_media_sosial`).

- **Laporan klien** tampil di halaman proyek sebagai indikator, grafik harian interaktif, dan konten terbaik; PDF-nya memuat isi yang sama. Lihat "Laporan klien".
- **Angka bulanan** berasal dari angka harian yang tersimpan; hari yang belum tercatat disebut ("12 dari 31 hari tercatat"). Instagram tidak memberi tayangan harian, jadi yang ditulis angka 30 hari terakhir bila rentangnya sebagian besar di bulan itu. Buat laporan dalam beberapa hari pertama bulan berikutnya.
- **Konten terbaik**: konten 90 hari terakhir dengan interaksi minimal 1,2 kali median akunnya sendiri; akun dengan kurang dari 5 konten dilewati. Caption dari Sora memakainya sebagai contoh pola. Klien dengan lebih dari satu brand dilewati, karena akun dipasangkan ke klien dan kontennya tidak diketahui milik brand mana.

## Generate gambar dan video

Kartu **Pembuatan media** (kedua divisi), Moodboard, dan Asisten membuat gambar dan video lewat dua jalur, lalu menyimpan hasilnya sebagai berkas proyek. fal.ai tidak dipakai lagi sejak 20 Des 2026 (akun dikunci).

| Jalur | Kunci env | Model |
| --- | --- | --- |
| Google Gemini API langsung | `GEMINI_API_KEY` | Nano Banana 3 (`gemini-nano-banana-3`): gambar dari teks dan ubah gambar, 1K |
| Higgsfield API | `HF_CREDENTIALS` (`KEY_ID:KEY_SECRET`) | Seedream 5.0 Pro: gambar dari teks dan ubah gambar, 1.5K. Seedance 2.5: video dari teks dan dari gambar, 720p, 5 atau 10 detik |
| Tripo API | `TRIPO_API_KEY` | Tripo 3.1: model 3D (GLB bertekstur PBR) dari teks (maks 1024 karakter) atau dari satu gambar, hanya di menu Model 3D (WP Build) |

- **Pilihan model** (daftar `MEDIA_MODELS` di `lib/media.ts`) hanya menampilkan model yang kunci penyedianya terpasang. Moodboard dan Asisten memilih sendiri: gambar pakai Nano Banana 3 bila Gemini terpasang, kalau tidak Seedream 5.0 Pro; video pakai Seedance 2.5. Nano Banana tidak tersedia di API Higgsfield (katalog 21 Des 2026), jadi jalur Gemini tetap dipakai untuk model itu. Model fal.ai lama tetap di daftar sebagai "dipensiunkan" supaya riwayat masih berlabel.
- **Gambar acuan** di Pembuatan media: diunggah lewat tombol unggah di kotak tulis (JPG, PNG, WebP; tersimpan di Berkas proyek), atau dipilih dari gambar proyek pada jenis "Ubah gambar" dan "Video dari gambar". Begitu gambar diunggah, jenis teks berpindah ke pasangannya yang mengolah gambar.
- **Ingatan obrolan** di Pembuatan media dan Moodboard (`lib/mediaContext.ts`, `readMediaContext` di `lib/ai.ts`): model gambar hanya menerima satu prompt, jadi permintaan teks di ruang yang sudah berisi dibaca Claude bersama 8 permintaan terakhir di ruang itu. Lanjutan ("tulisannya lebih kecil") dikirim ke model pengolah gambar dengan gambar yang dimaksud sebagai acuan; permintaan yang berdiri sendiri tetap membuat gambar baru dengan teks aslinya. Bila gambar yang dimaksud masih diproses atau Claude gagal menjawab, permintaan ditolak tanpa biaya media. Tidak dipakai bila pengguna mengunggah atau memilih gambar acuan sendiri. Biaya Claude masuk pagu AI teks. Rasio "Otomatis" mengikuti gambar yang diubah, atau 16:9 untuk gambar baru (Moodboard: 3:4). Di Moodboard yang dibaca hanya permintaan gambar moodboard itu, dan gambar baru tetap berupa papan material dari lingkup, catatan, dan brand.
- **Brand sebagai acuan** (`lib/mediaBrand.ts`): gambar, video, dan model 3D dari teks mengikuti kartu Brand Memory **resmi** milik brand proyeknya. Teks pengguna tidak ditulis ulang; Claude menulis arahan brand (`brandDirection` di `lib/ai.ts`, maks 700 karakter) yang ditempel di bawahnya, jadi yang ditulis pengguna tetap didahulukan. Lanjutan obrolan, Moodboard, dan Tandai bagian juga membaca brand. Di ruang tanpa brand (mis. Umum) pengguna memilih brand di kotak tulis, dan pilihan terakhirnya diingat. Brand tanpa kartu resmi tidak dipakai dan ditandai "belum ada isi". Brand yang dipakai dicatat di `media_jobs.brand_id` dan tampil di bawah permintaan. Bila Claude gagal, permintaan ditolak tanpa biaya media. Yang dibaca hanya teks kartu: logo dan foto brand tidak ikut dikirim. Model 3D dari gambar tidak memakai brand karena Tripo hanya membaca gambarnya.
- **Sora dan brand**: untuk gambar dan video, `brandGate` menahan alat (`siapkan_draf` jenis media, `buat_media` di WhatsApp) sampai Sora membaca brand proyek tujuannya di putaran sebelumnya; satu jawaban tetap hanya memakai satu brand. Draf tugas dan laporan klien juga membaca brand. RAB dan daftar pembelian tidak: isinya hanya dari lingkup pekerjaan.
- **Tandai bagian** (`lib/ui/MarkEditor.tsx`, `lib/markShape.ts`, `lib/markImage.ts`, `lib/markBlend.ts`): pratinjau gambar di Pembuatan media dan Moodboard punya tombol untuk menyapu atau melingkari area yang ingin diubah. Model gambar tidak menerima mask, jadi model menerima gambar asli dan salinannya yang dicat di area tanda, lalu server menempelkan perubahannya ke gambar asli. Penempelannya (`lib/markBlend.ts`) membatalkan geseran warna model, mengambil hanya objek yang berubah, dan membiarkan objek yang sedikit keluar dari tanda tetap utuh (paling jauh 35% dari akar luas tanda; tidak berlaku bila model mengecat ulang seluruh sekitarnya). Selain itu, piksel di luar tanda berasal dari gambar asli (JPG disimpan ulang dengan kualitas 95; gambar di atas 2560 px dikecilkan). Bila hasil model tidak sejajar atau gambar asalnya sudah dihapus, permintaan gagal dan hasil mentahnya tidak disimpan. Salinan sementara tersapu setelah sehari.
- **Alur Gemini**: dipanggil di latar belakang proses server (tanpa antrean). Hasil ditahan di memori sampai halaman yang terbuka menyimpannya ke bucket. Bila server restart di tengah jalan, permintaan itu ditandai gagal.
- **Unduh SVG** (`lib/vectorize.ts`, `/files/[id]/svg`, `lib/ui/SvgDownload.tsx`): pratinjau gambar di Pembuatan media punya tombol yang menjiplak gambar menjadi bentuk vektor (VTracer, di server, tanpa AI dan tanpa biaya). Cocok untuk logo, ikon, dan ilustrasi berwarna rata; foto menjadi bergaya poster, gradasi menjadi warna rata, dan tulisan menjadi bentuk, bukan teks yang bisa diketik ulang. Gambar rumit dijiplak pada resolusi lebih kecil (paling banyak sekitar 12 ribu bentuk) supaya muat di memori server 1 GB. Dikerjakan bergiliran dengan Tandai bagian dan tidak disimpan ke Berkas.
- **Alur Higgsfield** (`lib/higgsfield.ts`): permintaan masuk antrean Higgsfield; app menanyakan status saat halaman Pembuatan media atau Moodboard terbuka, lalu mengunduh hasil dari CDN mereka (tanpa kunci) ke bucket. Status `failed` dan `nsfw` (kredit dikembalikan), `canceled`, dan selesai tanpa URL dicatat gagal. Permintaan yang masih antre bisa dibatalkan.
- **Alur Tripo** (`lib/tripo.ts`): tombol "Generate 3D" di halaman Model 3D mengirim deskripsi teks, atau satu gambar proyek bila dipilih (URL bertanda tangan 1 jam), ke antrean Tripo. Hasil GLB diunduh ke bucket dan langsung muncul sebagai model di halaman itu. Status `failed`, `banned`, `expired`, dan `cancelled` dicatat gagal (Tripo tidak menagih task gagal). Tripo tidak punya pembatalan. Kunci Tripo saja tidak mengaktifkan Generate, Moodboard, atau Schedule Content.
- **Hasil** diperiksa bahwa isinya memang gambar atau video, lalu muncul di panel Berkas. Hanya hasil yang tersimpan yang berstatus "Selesai".
- **Pagu media** terpisah dari pagu AI teks: bawaan US$ 30 per bulan kalender WIB (tampil dan diisi dalam Rupiah), diubah super admin di `/pemakaian-ai`. Batas lain: US$ 5 per permintaan, 3 permintaan aktif per orang, 8 untuk seluruh aplikasi, deskripsi maks 2000 karakter.
- **Angka biaya adalah perkiraan**: Nano Banana 3 US$ 0,05 per gambar; Seedream 5.0 Pro US$ 0,054 per gambar 1.5K (harga halaman model); Seedance 2.5 720p US$ 0,264 per detik, dari tagihan asli video uji 5 detik dengan suara (US$ 1,32, 21 Des 2026); harga 720p tidak tercantum di dokumentasi Higgsfield. Tripo 3.1 bertekstur US$ 0,30 per model dari gambar dan US$ 0,20 dari teks (halaman harga Tripo, 21 Des 2026). P1 dari gambar US$ 0,50 (halaman yang sama, 31 Des 2026). Tagihan resmi di Google Cloud Billing, dasbor API Higgsfield, dan platform Tripo.
- **Privasi**: deskripsi dan gambar acuan dikirim ke penyedia model. Untuk Gemini, server mengambil gambar acuan dari bucket lalu mengirim isinya; untuk Higgsfield, yang dikirim URL bertanda tangan (1 jam) supaya Higgsfield mengambilnya sendiri. Jangan memakai bahan klien yang tidak boleh keluar dari tim. Gambar dari Google memuat watermark SynthID.
- Permintaan Gemini tidak bisa dibatalkan setelah dikirim.

Mengaktifkan (sekali; butuh penyimpanan berkas yang sudah aktif; boleh salah satu jalur, beberapa, atau semuanya):

1. Gemini: buat API key di [Google AI Studio](https://aistudio.google.com/apikey) dan aktifkan billing. Higgsfield: buat API key di konsol API Higgsfield dan isi saldo (prabayar, terpisah dari langganan web). Tripo: buat API key di platform.tripo3d.ai dan isi saldo (prabayar). Kunci hanya dimasukkan di server, jangan dikirim lewat chat atau disimpan di repo.
2. Di server sebagai root: `bash /opt/narta/app/deploy/setup-media.sh`. Skrip meminta ketiga kunci (Enter untuk membiarkan yang sudah ada, isian tidak ditampilkan), mengujinya tanpa biaya (`scripts/media-check.ts`; untuk Tripo sekalian mencetak saldo), dan hanya bila lulus menulis `GEMINI_API_KEY` / `HF_CREDENTIALS` / `TRIPO_API_KEY` ke `/etc/narta.env` (menghapus `FAL_KEY` lama) lalu me-restart layanan.

Tanpa kunci penyedia atau tanpa `S3_*`, halaman Pembuatan media hanya menampilkan keterangan "belum aktif" dan tidak ada permintaan yang keluar dari server.

Uji lokal Higgsfield dengan SDK resmi (berbayar, 1 video 5 detik 720p): isi `HF_CREDENTIALS` di `.env.local`, lalu `node --experimental-strip-types scripts/higgsfield/index.ts`.

Batas yang diketahui:

- Integrasi ditulis dari dokumentasi penyedia (Des 2026) dan diuji dengan penyedia tiruan. Uji pertama di produksi: satu gambar atau video, lalu cek `/pemakaian-ai` dan tagihan penyedia.
- Uji kunci Higgsfield mengandalkan jawaban 404 untuk request yang tidak ada (kunci sah) dan 401 (kunci salah); perilaku ini belum tercantum di dokumentasi.
- `GEMINI_TEST_ORIGIN` dan `HF_TEST_ORIGIN` hanya untuk uji lokal dengan penyedia tiruan. Jangan dipasang di server: semua permintaan, termasuk kunci, akan dikirim ke alamat itu.

## Struktur

- `lib/config.ts`: semua daftar status (placeholder sampai dokumen konteks diterima).
- `lib/db.ts`, `lib/schema.sql`: database dan pembuatan kode proyek.
- `lib/projectNames.ts`: kode proyek (NRT-…/WPB-…) tidak pernah ditampilkan. Tampilkan nama proyek (`projectLabel` untuk pilihan); teks tersimpan atau buatan AI lewat `hideCodes`.
- `lib/ai.ts`: semua panggilan AI (output terstruktur, log ke `ai_logs`).
- `lib/calendar.ts`, `app/kalender`: kalender gabungan per bulan (tenggat tugas, konten terbit, to-do pribadi), dibatasi per divisi.
- `lib/todos.ts`: to-do pribadi di halaman Tugas saya; hanya pemiliknya yang bisa melihat.
- `lib/aiUsage.ts`: perkiraan biaya AI per bulan dan pagu bulanan.
- `lib/briefFiles.ts`: jenis dan batas PDF atau gambar yang dibaca AI (Sora, dokumen brand).
- `lib/assistant.ts`, `app/projects/[id]/asisten`: Asisten AI per proyek (percakapan tersimpan per proyek, jawaban mengalir). Memanggil AI lewat `streamChat()` di `lib/ai.ts`, jadi ikut pagu dan tercatat di `ai_logs`.
- `lib/budget.ts`, `app/projects/[id]/anggaran`: RAB dan pembelian WP Build (hitungan bilangan bulat, validasi angka, draf AI tanpa angka, lembar cetak).
- `lib/materialBoard.ts`: bentuk tetap papan material di Moodboard dan pembacaan gambar acuannya.
- `lib/moodboard.ts`, `app/projects/[id]/moodboard`: moodboard WP Build (gambar = berkas proyek bertanda `board`, catatan dan tautan, arah konsep dari AI).
- `lib/drawings.ts`, `app/projects/[id]/gambar`, `app/review/gambar`: review gambar kerja WP Build (versi = berkas proyek bertanda `drawing_id`, catatan, keputusan tim atau klien lewat link bertoken).
- `lib/model3d.ts`, `app/projects/[id]/model`, `lib/ui/ModelViewer.tsx`, `lib/ui/modelScene3d.ts`, `lib/ui/tourScene3d.ts`, `lib/ui/avatar3d.ts`, `lib/ui/tour3d.ts`, `lib/ui/walk3d.ts`, `lib/ui/stageFull.ts`: model 3D WP Build (penampil GLB di browser, Tur 3D dengan avatar, ringkasan model dari bagian JSON berkas, konteks untuk Asisten AI).
- `lib/ui/ClientView.tsx`: kerangka halaman klien tur 360 dan model 3D (hanya "WP Build · …" dan penampil setinggi layar; nama klien dan proyek tidak tampil).
- `lib/modelObjects.ts`, `lib/ui/added3d.ts`, `lib/ui/useAdded.ts`, `lib/ui/AddObject.tsx`: benda tambahan dari GLB lain di dalam satu model (tabel `model_objects`).
- `lib/modelShare.ts`, `app/review/model`: link klien bertoken untuk satu model 3D (`ModelViewer` tanpa `save` = hanya melihat).
- `lib/ui/particles3d.ts`, `lib/ui/ParticleCanvas.tsx`: mesin partikel 3D bersama (kursor, warna pelangi per tema, jeda di luar layar, cadangan tanpa WebGL). Bentuk baru cukup menulis vertex shader dan mendaftarkannya di `SHAPES`.
- `lib/ui/GenLoading.tsx`, `lib/ui/particleOrb3d.ts`: bola partikel 3D selama gambar, video, atau model dibuat; terurai jadi debu lalu utuh lagi, dan tersibak di sekitar kursor. Tampil tanpa bingkai atau bubble. Kembali ke titik halftone CSS bila WebGL tidak tersedia.
- `lib/ui/ParticleRing.tsx`, `lib/ui/particleRing3d.ts`: cincin partikel 3D di halaman Model 3D, Tur virtual 360°, Moodboard, dan Pembuatan media yang masih kosong, bereaksi ke kursor dan sentuhan. Teks keadaan kosong hanya untuk pembaca layar. Diam bila pengguna meminta gerak dikurangi; titiknya berwarna pelangi dan mengikuti tema; kembali ke ikon dan teks bila WebGL tidak tersedia.
- `lib/tour.ts`, `app/projects/[id]/tur`, `app/review/tur`, `lib/ui/PanoViewer.tsx`, `lib/ui/panoScene3d.ts`, `lib/ui/pano360.ts`: tur 360 WP Build (panorama = berkas proyek bertanda `pano`, penampil di browser, titik pindah antarruang, link klien bertoken).
- `lib/decks.ts`, `app/projects/[id]/presentasi`, `lib/ui/SlideView.tsx`, `lib/ui/DeckPlayer.tsx`: presentasi proyek (slide 16:9, mode tayang, cetak PDF, kerangka dari AI lewat `draftDeck()` di `lib/ai.ts`).
- `lib/media.ts`, `lib/mediaProvider.ts`, `app/projects/[id]/generate`, `lib/ui/MediaForm.tsx`, `scripts/media-check.ts`: generate gambar (job di tabel `media_jobs`, adaptor Google Gemini, pagu media, hasil disimpan sebagai berkas proyek).
- `lib/backup.ts`, `instrumentation.ts`, `scripts/db-backup.ts`: backup harian database ke object storage dan pemulihannya.
- `lib/content.ts`: logika alur konten (hashtag, hitung revisi, link pratinjau klien, keputusan klien).
- `app/review/`: halaman pratinjau untuk klien, satu-satunya halaman tanpa login. Aksesnya lewat token acak 128-bit yang kedaluwarsa (14 hari) dan bisa dicabut.
- `app/actions.ts`: semua mutasi; setiap action memanggil `requireUser()`.
- `lib/teamChat.ts`, `lib/teamImages.ts`, `app/chat`, `lib/ui/TeamChat.tsx`, `lib/ui/ChatUnread.tsx`: chat tim. Hanya tiga ruang: Semua tim, WP Build, dan Studio Narta (staf hanya melihat ruang divisinya); pesan dari ruang per proyek yang lama tetap tersimpan di database tetapi tidak ditampilkan. Gambar chat (JPG, PNG, WebP, GIF, maks 10 per pesan) dikirim utuh ke bucket yang sama dengan Berkas, kunci `chat/...`, dan hanya bisa dibuka anggota ruangnya; aplikasi tidak membatasi ukurannya, batas R2 untuk sekali kirim sekitar 5 GB. Bubble memuat versi kecil buatan browser pengirim, ukuran asli baru dimuat saat dibuka. Gambar yang tidak jadi dikirim dibersihkan setelah sehari. Menu pesan (`lib/ui/MsgMenu.tsx`: tombol kecil di bubble pada desktop, tahan pesan di HP) berisi Balas, Reaksi, Sematkan (maks 3 per ruang, berlaku untuk semua anggota), dan Salin; untuk pesan sendiri juga Info (siapa yang sudah membaca dan jamnya) dan Tarik pesan kapan saja: isi dan gambarnya dihapus untuk semua orang, dan di ruang tersisa keterangan bahwa pesannya ditarik (cadangan database lama masih memuat teksnya sampai cadangan itu kedaluwarsa). Centang dua di pesan sendiri abu saat terkirim dan biru setelah semua akun yang bisa melihat ruang itu membacanya; akun yang belum pernah membuka ruang ikut menahan. Perubahan pada pesan lama sampai ke layar lain lewat nomor `team_messages.rev`. Angka belum dibaca diperbarui tiap 15 detik (3 detik di halaman chat); pesan ditandai sudah dibaca hanya saat ruangnya terlihat di layar.
- `lib/storage.ts`, `lib/files.ts`, `app/files/`: berkas proyek. Tanda tangan URL object storage, catatan berkas dan pembersihan unggahan gagal, action unggah/hapus, dan rute unduh `/files/[id]`.
