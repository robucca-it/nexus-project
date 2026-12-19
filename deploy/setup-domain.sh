#!/usr/bin/env bash
# Atur domain app di Caddy (HTTPS otomatis). Jalankan sebagai root di server:
#   bash /opt/narta/app/deploy/setup-domain.sh
# DOMAIN = alamat utama. REDIRECT_FROM = alamat lama yang dialihkan permanen ke DOMAIN (pisahkan dengan spasi).
# Caddyfile lama disimpan sebagai /etc/caddy/Caddyfile.bak. Bila konfigurasi baru tidak valid, Caddy tidak diubah.
set -euo pipefail

DOMAIN="${DOMAIN:-office.studionarta.com}"
REDIRECT_FROM="${REDIRECT_FROM:-afifnashan.site www.afifnashan.site app.afifnashan.site}"
CADDYFILE=/etc/caddy/Caddyfile

[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root." >&2; exit 1; }

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
{
  printf '%s {\n\treverse_proxy 127.0.0.1:3000\n}\n' "$DOMAIN"
  if [ -n "$REDIRECT_FROM" ]; then
    printf '%s {\n\tredir https://%s{uri} permanent\n}\n' "$(echo $REDIRECT_FROM | sed 's/ /, /g')" "$DOMAIN"
  fi
} > "$tmp"

caddy validate --adapter caddyfile --config "$tmp" >/dev/null || { echo "Konfigurasi Caddy tidak valid, tidak diubah." >&2; exit 1; }
[ -f "$CADDYFILE" ] && cp "$CADDYFILE" "$CADDYFILE.bak"
install -m 644 "$tmp" "$CADDYFILE"
systemctl reload caddy || systemctl restart caddy

echo "Selesai. Buka https://$DOMAIN (sertifikat HTTPS butuh DNS $DOMAIN mengarah ke server ini)."
