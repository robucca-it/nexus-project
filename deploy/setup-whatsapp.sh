#!/usr/bin/env bash
# Pasang jembatan WhatsApp Sora (layanan narta-wa). Jalankan SEKALI sebagai root di server:
#   bash /opt/narta/app/deploy/setup-whatsapp.sh 6281234567890
# Argumen: nomor WhatsApp khusus Sora (boleh 08..., diubah ke 62...). Nomor ini harus sudah aktif di
# aplikasi WhatsApp di HP. Skrip mencetak KODE PAIRING; masukkan di HP Sora:
#   WhatsApp > Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon.
# Aman dijalankan ulang (mis. ganti nomor: hapus /var/lib/narta-wa dulu, lalu jalankan dengan nomor baru).
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Jalankan sebagai root." >&2; exit 1; }
APP_DIR=/opt/narta/app
ENV_FILE=/etc/narta.env
AUTH_DIR=/var/lib/narta-wa
DOMAIN="${DOMAIN:-office.studionarta.com}"

NUM=$(printf '%s' "${1:-}" | tr -cd '0-9')
case "$NUM" in 0*) NUM="62${NUM#0}" ;; esac
[[ "$NUM" =~ ^[1-9][0-9]{7,14}$ ]] || { echo "Pakai: bash $0 6281234567890" >&2; exit 1; }

# KEY=VALUE di /etc/narta.env: ganti bila ada, tambahkan bila belum.
set_env() {
  if grep -q "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}
set_env WA_NUMBER "$NUM"
grep -q '^WA_TOKEN=' "$ENV_FILE" || set_env WA_TOKEN "$(openssl rand -hex 32)"
grep -q '^APP_URL=' "$ENV_FILE" || set_env APP_URL "https://$DOMAIN"

install -d -o narta -g narta -m 700 "$AUTH_DIR"
runuser -u narta -- bash -c "cd '$APP_DIR/wa-bridge' && npm ci --omit=dev"
# narta-update versi baru ikut memperbarui dan menyalakan ulang jembatan saat deploy.
install -o root -g root -m 755 "$APP_DIR/deploy/narta-update" /usr/local/bin/narta-update

cat > /etc/systemd/system/narta-wa.service <<UNIT
[Unit]
Description=Narta Dev - jembatan WhatsApp Sora
After=network-online.target narta.service
Wants=network-online.target

[Service]
User=narta
WorkingDirectory=$APP_DIR/wa-bridge
EnvironmentFile=$ENV_FILE
Environment=WA_AUTH_DIR=$AUTH_DIR
ExecStart=/usr/bin/node --experimental-strip-types bridge.ts
Restart=on-failure
RestartSec=15
MemoryMax=350M
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl restart narta # app membaca WA_NUMBER, WA_TOKEN, APP_URL
since=$(date '+%Y-%m-%d %H:%M:%S')
systemctl enable narta-wa >/dev/null
systemctl restart narta-wa

echo "Menunggu jembatan tersambung…"
for _ in $(seq 1 60); do
  out=$(journalctl -u narta-wa --since "$since" --no-pager -o cat 2>/dev/null || true)
  if grep -q 'KODE PAIRING' <<<"$out"; then
    echo
    grep -A1 'KODE PAIRING' <<<"$out" | sed 's/^[^ ]* //'
    echo
    echo "Masukkan kodenya dalam 1-2 menit. Cek hasilnya: journalctl -u narta-wa -f (tunggu 'Tersambung sebagai')."
    echo "Kode kedaluwarsa? Jalankan: systemctl restart narta-wa && journalctl -u narta-wa -f"
    exit 0
  fi
  if grep -q 'Tersambung sebagai' <<<"$out"; then
    echo "Sudah tersambung ke WhatsApp. Selesai."
    exit 0
  fi
  if ! systemctl is-active --quiet narta-wa; then
    echo "Jembatan berhenti. Lihat: journalctl -u narta-wa -n 50" >&2
    exit 1
  fi
  sleep 1
done
echo "Belum ada kode setelah 60 detik. Lihat: journalctl -u narta-wa -f" >&2
exit 1
