#!/usr/bin/env bash
# Aktifkan Generate di server. Tiga penyedia, boleh salah satu, beberapa, atau semuanya:
#   - Google Gemini API (Nano Banana 3, gambar): GEMINI_API_KEY
#   - Higgsfield API (Seedream 5.0 Pro gambar, Seedance 2.5 video): HF_CREDENTIALS (KEY_ID:KEY_SECRET)
#   - Tripo API (model 3D GLB dari gambar, menu Model 3D): TRIPO_API_KEY
# Jalankan sebagai root di server (README, bagian "Generate gambar dan video"):
#   bash /opt/narta/app/deploy/setup-media.sh
# Kosongkan isian (tekan Enter) untuk membiarkan kunci yang sudah ada. Kunci diuji dulu (tidak
# ditagih); hanya bila lulus, nilainya ditulis ke /etc/narta.env, FAL_KEY lama dihapus, dan layanan
# di-restart. Aman dijalankan ulang. Kunci tidak dicetak.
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
clean() { printf '%s' "$1" | tr -d '[:space:]'; }
current() { grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true; }

read -rsp "Gemini API key (Enter = biarkan yang ada, tidak ditampilkan): " NEW_GEMINI; echo
read -rsp "Higgsfield KEY_ID:KEY_SECRET (Enter = biarkan yang ada, tidak ditampilkan): " NEW_HF; echo
read -rsp "Tripo API key (Enter = biarkan yang ada, tidak ditampilkan): " NEW_TRIPO; echo
NEW_GEMINI=$(clean "$NEW_GEMINI"); NEW_HF=$(clean "$NEW_HF"); NEW_TRIPO=$(clean "$NEW_TRIPO")
[ -n "$NEW_GEMINI$NEW_HF$NEW_TRIPO" ] || { echo "Tidak ada kunci baru. Tidak ada yang diubah."; exit 0; }
for v in "$NEW_GEMINI" "$NEW_HF" "$NEW_TRIPO"; do
  case "$v" in *[!\ -~]*) echo "Ada karakter yang tidak sah. Salin ulang kuncinya." >&2; exit 1;; esac
done
GEMINI_API_KEY=${NEW_GEMINI:-$(current GEMINI_API_KEY)}
HF_CREDENTIALS=${NEW_HF:-$(current HF_CREDENTIALS)}
TRIPO_API_KEY=${NEW_TRIPO:-$(current TRIPO_API_KEY)}

# Uji dengan nilai baru lewat environment (tidak lewat argumen perintah, tidak menyentuh file env).
export GEMINI_API_KEY HF_CREDENTIALS TRIPO_API_KEY
echo "Menguji kunci (tidak ditagih) ..."
if ! (cd "$APP_DIR" && runuser -u narta -- node --no-warnings --experimental-strip-types scripts/media-check.ts); then
  echo >&2
  echo "Uji gagal: $ENV_FILE TIDAK diubah dan layanan tidak di-restart." >&2
  exit 1
fi

# Ganti isi file di tempat (pemilik dan izin file tetap), tanpa menyentuh baris lain.
umask 077
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
grep -v -E '^(FAL_KEY|GEMINI_API_KEY|HF_CREDENTIALS|TRIPO_API_KEY)=' "$ENV_FILE" > "$tmp" || true
[ -z "$GEMINI_API_KEY" ] || echo "GEMINI_API_KEY=$GEMINI_API_KEY" >> "$tmp"
[ -z "$HF_CREDENTIALS" ] || echo "HF_CREDENTIALS=$HF_CREDENTIALS" >> "$tmp"
[ -z "$TRIPO_API_KEY" ] || echo "TRIPO_API_KEY=$TRIPO_API_KEY" >> "$tmp"
cat "$tmp" > "$ENV_FILE"

systemctl restart "$SERVICE"
echo "Selesai. Generate aktif: $SITE_URL"
