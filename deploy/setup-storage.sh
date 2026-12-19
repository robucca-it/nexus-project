#!/usr/bin/env bash
# Aktifkan penyimpanan berkas proyek (object storage S3-compatible, mis. Cloudflare R2) di server.
# Jalankan sebagai root di server, setelah bucket, token API, dan CORS dibuat (README, bagian "Berkas proyek"):
#   bash /opt/narta/app/deploy/setup-storage.sh
# Menguji bucket dulu dengan nilai yang diketik; hanya bila lulus, S3_* ditulis ke /etc/narta.env
# (nilai lama diganti) dan layanan di-restart. Aman dijalankan ulang. Rahasia tidak dicetak.
set -euo pipefail

ENV_FILE="${ENV_FILE:-/etc/narta.env}"
APP_DIR="${APP_DIR:-/opt/narta/app}"
DOMAIN="${DOMAIN:-office.studionarta.com}"
SITE_URL="${SITE_URL:-https://$DOMAIN}"
SERVICE=narta

[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root." >&2; exit 1; }
[ -f "$ENV_FILE" ] || { echo "$ENV_FILE belum ada. Jalankan setup-droplet.sh dulu." >&2; exit 1; }

# Baca satu nilai. Spasi dan baris baru dibuang: tempelan dari dashboard sering membawanya,
# dan satu karakter tak terlihat saja membuat tanda tangan permintaan ditolak.
ask() { # ask NAMA_VARIABEL "Pertanyaan" [hidden]
  local v
  if [ "${3:-}" = hidden ]; then read -rsp "$2: " v; echo; else read -rp "$2: " v; fi
  v=$(printf '%s' "$v" | tr -d '[:space:]')
  [ -n "$v" ] || { echo "Tidak boleh kosong." >&2; exit 1; }
  case "$v" in *[!\ -~]*) echo "Ada karakter yang tidak sah (bukan huruf, angka, atau simbol biasa). Salin ulang nilainya." >&2; exit 1;; esac
  printf -v "$1" '%s' "$v"
}

ask S3_ENDPOINT "S3 endpoint (https://<ACCOUNT_ID>.r2.cloudflarestorage.com)"
ask S3_BUCKET "Nama bucket"
ask S3_ACCESS_KEY_ID "Access Key ID"
ask S3_SECRET_ACCESS_KEY "Secret Access Key (tidak ditampilkan)" hidden
S3_ENDPOINT="${S3_ENDPOINT%/}"
case "$S3_ENDPOINT" in https://*) ;; *) echo "Endpoint harus diawali https://" >&2; exit 1;; esac
case "$S3_ENDPOINT" in */"$S3_BUCKET") echo "Endpoint tidak boleh diakhiri nama bucket: pakai https://<ACCOUNT_ID>.r2.cloudflarestorage.com saja." >&2; exit 1;; esac

# Uji dengan nilai baru lewat environment (tidak lewat argumen perintah, tidak menyentuh file env).
export S3_ENDPOINT S3_BUCKET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY
S3_REGION=$(grep -E '^S3_REGION=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true)
if [ -n "$S3_REGION" ]; then export S3_REGION; fi
echo "Menguji bucket ..."
if ! (cd "$APP_DIR" && runuser -u narta -- node --no-warnings --experimental-strip-types scripts/storage-check.ts "$SITE_URL"); then
  echo >&2
  echo "Uji gagal: $ENV_FILE TIDAK diubah dan layanan tidak di-restart." >&2
  echo "Perbaiki sesuai pesan di atas (token, nama bucket, atau CORS), lalu jalankan skrip ini lagi." >&2
  exit 1
fi

# Ganti isi file di tempat (pemilik dan izin file tetap), tanpa menyentuh baris lain.
umask 077
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
grep -v -E '^S3_(ENDPOINT|BUCKET|ACCESS_KEY_ID|SECRET_ACCESS_KEY)=' "$ENV_FILE" > "$tmp" || true
{
  echo "S3_ENDPOINT=$S3_ENDPOINT"
  echo "S3_BUCKET=$S3_BUCKET"
  echo "S3_ACCESS_KEY_ID=$S3_ACCESS_KEY_ID"
  echo "S3_SECRET_ACCESS_KEY=$S3_SECRET_ACCESS_KEY"
} >> "$tmp"
cat "$tmp" > "$ENV_FILE"

systemctl restart "$SERVICE"
echo "Selesai. Panel Berkas aktif di halaman proyek: $SITE_URL"
