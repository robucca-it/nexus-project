#!/usr/bin/env bash
# Pasang deploy otomatis (jalankan SEKALI di server sebagai root, setelah git pull):
#   bash deploy/setup-autodeploy.sh "ssh-ed25519 AAAA... narta-deploy"
# Argumen: kunci PUBLIK untuk GitHub Actions. Kunci itu hanya boleh menjalankan
# /usr/local/bin/narta-update (forced command, tanpa shell, tanpa forwarding).
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Jalankan sebagai root." >&2; exit 1; }
PUBKEY="${1:-}"
case "$PUBKEY" in
  ssh-ed25519\ *) ;;
  *) echo "Argumen harus kunci publik ssh-ed25519 (diawali 'ssh-ed25519 ')." >&2; exit 1 ;;
esac
case "$PUBKEY" in
  *\"*|*$'\n'*) echo "Kunci tidak valid." >&2; exit 1 ;;
esac

HERE="$(cd "$(dirname "$0")" && pwd)"
install -o root -g root -m 755 "$HERE/narta-update" /usr/local/bin/narta-update

install -d -m 700 /root/.ssh
AUTH=/root/.ssh/authorized_keys
touch "$AUTH"; chmod 600 "$AUTH"
KEYBODY=$(printf '%s' "$PUBKEY" | awk '{print $2}')
if grep -qF "$KEYBODY" "$AUTH"; then
  echo "Kunci deploy sudah terdaftar, dilewati."
else
  printf 'command="/usr/local/bin/narta-update",restrict %s\n' "$PUBKEY" >> "$AUTH"
  echo "Kunci deploy ditambahkan ke $AUTH (hanya bisa menjalankan narta-update)."
fi
echo "Selesai. Jalankan 'narta-update' sekali sekarang untuk menarik versi terbaru."
