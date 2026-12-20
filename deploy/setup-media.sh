#!/usr/bin/env bash
# Aktifkan Generate gambar (Google Gemini API, Nano Banana 3) di server.
# Jalankan sebagai root di server, setelah Gemini API key dibuat di Google AI Studio dan billing aktif
# (README, bagian "Generate gambar dan video"):
#   bash /opt/narta/app/deploy/setup-media.sh
# Menguji kunci dulu (membaca data model, tidak ditagih); hanya bila lulus, GEMINI_API_KEY ditulis ke
# /etc/narta.env (nilai lama diganti), FAL_KEY lama dihapus, dan layanan di-restart. Aman dijalankan
# ulang. Kunci tidak dicetak.
set -euo pipefail

ENV_FILE="${ENV_FILE:-/etc/narta.env}"
APP_DIR="${APP_DIR:-/opt/narta/app}"
DOMAIN="${DOMAIN:-office.studionarta.com}"
SITE_URL="${SITE_URL:-https://$DOMAIN}"
SERVICE=narta

[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root." >&2; exit 1; }
[ -f "$ENV_FILE" ] || { echo "$ENV_FILE belum ada. Jalankan setup-droplet.sh dulu." >&2; exit 1; }
grep -q -E '^S3_ENDPOINT=.+' "$ENV_FILE" || echo "Catatan: penyimpanan berkas (S3_*) belum diatur. Generate baru aktif setelah setup-storage.sh juga dijalankan."

# Spasi dan baris baru dibuang: tempelan dari dasbor sering membawanya.
read -rsp "Gemini API key (tidak ditampilkan): " GEMINI_API_KEY; echo
GEMINI_API_KEY=$(printf '%s' "$GEMINI_API_KEY" | tr -d '[:space:]')
[ -n "$GEMINI_API_KEY" ] || { echo "Tidak boleh kosong." >&2; exit 1; }
case "$GEMINI_API_KEY" in *[!\ -~]*) echo "Ada karakter yang tidak sah. Salin ulang kuncinya." >&2; exit 1;; esac

# Uji dengan nilai baru lewat environment (tidak lewat argumen perintah, tidak menyentuh file env).
export GEMINI_API_KEY
echo "Menguji kunci (membaca data model, tidak ditagih) ..."
if ! (cd "$APP_DIR" && runuser -u narta -- node --no-warnings --experimental-strip-types scripts/media-check.ts); then
  echo >&2
  echo "Uji gagal: $ENV_FILE TIDAK diubah dan layanan tidak di-restart." >&2
  exit 1
fi

# Ganti isi file di tempat (pemilik dan izin file tetap), tanpa menyentuh baris lain.
umask 077
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
grep -v -E '^(FAL_KEY|GEMINI_API_KEY)=' "$ENV_FILE" > "$tmp" || true
echo "GEMINI_API_KEY=$GEMINI_API_KEY" >> "$tmp"
cat "$tmp" > "$ENV_FILE"

systemctl restart "$SERVICE"
echo "Selesai. Generate gambar aktif: $SITE_URL"
