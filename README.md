# Narta Dev

Sistem operasional internal untuk Studio Narta (NRT) dan WP Build (WPB): lead dari WhatsApp, proyek berkode `NRT/WPB-YYYY-NNN`, tugas, kalender konten, dan laporan klien, dengan AI untuk membuat draf.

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

## Struktur

- `lib/config.ts`: semua daftar status (placeholder sampai dokumen konteks diterima).
- `lib/db.ts`, `lib/schema.sql`: database dan pembuatan kode proyek.
- `lib/ai.ts`: semua panggilan AI (output terstruktur, log ke `ai_logs`).
- `lib/content.ts`: logika alur konten (pilar, hashtag, hitung revisi, link pratinjau klien, keputusan klien).
- `app/review/`: halaman pratinjau untuk klien, satu-satunya halaman tanpa login. Aksesnya lewat token acak 128-bit yang kedaluwarsa (14 hari) dan bisa dicabut.
- `app/actions.ts`: semua mutasi; setiap action memanggil `requireUser()`.
