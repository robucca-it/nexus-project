# Narta Dev

Sistem operasional internal untuk Studio Narta (NRT) dan WP Build (WPB): lead dari WhatsApp, proyek berkode `NRT/WPB-YYYY-NNN`, tugas, kalender konten, dan laporan klien, dengan AI untuk membuat draf.

Scope, peta AI, dan pertanyaan terbuka: [docs/SCOPE.md](docs/SCOPE.md).

## Dashboard demo (GitHub Pages)

`docs/index.html` adalah dashboard demo statis (satu file, tanpa server) bergaya studionarta.com, dengan data contoh fiktif dan hasil AI yang disimulasikan. Untuk menayangkan: Settings → Pages → Source: *Deploy from a branch* → branch `main`, folder `/docs`. Halaman ini publik: jangan masukkan data klien asli ke dalamnya.

## Menjalankan lokal

Butuh Node.js 22+ dan satu project Supabase (gratis cukup untuk mulai).

1. Buat project di supabase.com. Pilih region dekat tim (mis. Singapore) dan samakan dengan region fungsi Vercel di `vercel.json` (`sin1`).
2. Jalankan isi `supabase/migrations/20261211000000_init.sql` di *SQL Editor* (atau `supabase db push` dengan Supabase CLI). Ini membuat tabel, fungsi, dan Row Level Security.
3. *Authentication → Sign In / Providers → Email*: matikan **Allow new users to sign up** dan nyalakan konfirmasi email sesuai kebutuhan. Akun tim dibuat admin lewat langkah 5.
4. `cp .env.example .env.local`, isi `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Project Settings → API Keys), dan `ANTHROPIC_API_KEY`.
5. Buat akun tim (butuh `SUPABASE_SECRET_KEY` di `.env.local`, hanya di laptop admin; jangan di-commit atau diisi di Vercel):

```bash
npm install
SEED_USERS="Nama:email@domain:ALL:admin" npm run seed   # cetak password awal
npm run dev                                              # http://localhost:3000
```

Tanpa `ANTHROPIC_API_KEY`, aplikasi tetap jalan; tombol AI menampilkan pesan bahwa AI belum aktif.

## Model keamanan

- Siapa pun dengan publishable key bisa memanggil API Supabase, jadi **RLS adalah batas keamanannya**, bukan kode Next.js. Semua tabel memakai RLS; akses hanya untuk akun yang punya baris di `public.profiles` (anggota tim). Akun Auth tanpa profil tidak melihat apa pun.
- `anon` tidak punya hak apa pun. Profil dan log AI tidak bisa diubah dari aplikasi; log AI hanya terbaca admin.
- Data masih terbuka untuk semua anggota lintas agency (NRT/WPB). Pembatasan per agency belum dibuat karena aturannya belum diputuskan client.
- Secret key tidak dipakai aplikasi, hanya `npm run seed`.

## Cek

```bash
npm test          # unit test + tes migrasi/RLS di Postgres (PGlite, tanpa Supabase)
npm run typecheck
npm run lint
npm run build
```

## Deploy ke Vercel

1. Import repo di vercel.com (Framework: Next.js terdeteksi otomatis).
2. Environment Variables (Production dan Preview): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `ANTHROPIC_API_KEY`, opsional `ANTHROPIC_MODEL`. **Jangan** isi `SUPABASE_SECRET_KEY`.
3. Di Supabase → Authentication → URL Configuration, set *Site URL* ke domain Vercel.
4. Aksi AI bisa lama; halaman yang memicunya diset `maxDuration = 60` detik.

Demo statis di `docs/` tetap dilayani GitHub Pages (data fiktif, tidak terhubung ke Supabase).

## Struktur

- `lib/config.ts`: semua daftar status (placeholder sampai dokumen konteks diterima).
- `supabase/migrations/`: skema Postgres, RLS, dan fungsi (`create_project`, `convert_lead`). Kode proyek dibuat di database dengan advisory lock.
- `lib/supabase/`: klien Supabase per-permintaan; `proxy.ts`: penyegaran sesi dan pengalihan ke /login.
- `lib/ai.ts`: semua panggilan AI (output terstruktur, log ke `ai_logs`).
- `app/actions.ts`: semua mutasi; setiap action memanggil `requireUser()`.
