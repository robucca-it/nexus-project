#!/usr/bin/env bash
# Setup server Narta Dev di Ubuntu 24.04 (Droplet DigitalOcean). Jalankan sebagai root, sekali:
#   ADMIN_NAME="Nama" ADMIN_EMAIL="email@domain" bash setup-droplet.sh
# Aman dijalankan ulang (update kode, build ulang, restart). Tidak menimpa SESSION_SECRET dan database yang sudah ada.
set -euo pipefail

DOMAIN="${DOMAIN:-app.afifnashan.site}"
REPO="${REPO:-https://github.com/robucca-it/nexus-project}"
APP_DIR=/opt/narta/app
DATA_DIR=/opt/narta/data
ENV_FILE=/etc/narta.env

[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root." >&2; exit 1; }
: "${ADMIN_NAME:?Isi ADMIN_NAME}"
: "${ADMIN_EMAIL:?Isi ADMIN_EMAIL}"
case "$ADMIN_NAME$ADMIN_EMAIL" in *:*|*,*) echo "ADMIN_NAME/ADMIN_EMAIL tidak boleh berisi : atau ," >&2; exit 1;; esac
export DEBIAN_FRONTEND=noninteractive

if [ ! -f "$ENV_FILE" ]; then
  read -rsp "ANTHROPIC_API_KEY (Enter jika belum ada; AI nonaktif sampai diisi): " AKEY; echo
  umask 077
  cat > "$ENV_FILE" <<ENV
ANTHROPIC_API_KEY=$AKEY
ANTHROPIC_MODEL=claude-opus-5-5
SESSION_SECRET=$(openssl rand -hex 32)
DATABASE_PATH=$DATA_DIR/narta-ops.db
NODE_ENV=production
ENV
fi

apt-get update -y
apt-get install -y ca-certificates curl gnupg git ufw sqlite3 build-essential python3 \
  debian-keyring debian-archive-keyring apt-transport-https

# Swap 2 GB agar build Next.js tidak kehabisan memori
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Node.js 22
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

# Caddy (HTTPS otomatis)
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

id narta >/dev/null 2>&1 || useradd --system --create-home --home-dir /opt/narta --shell /usr/sbin/nologin narta
mkdir -p "$DATA_DIR"; chown narta:narta "$DATA_DIR"; chmod 700 "$DATA_DIR"
chown root:narta "$ENV_FILE"; chmod 640 "$ENV_FILE"

if [ -d "$APP_DIR/.git" ]; then
  runuser -u narta -- git -C "$APP_DIR" pull --ff-only
else
  runuser -u narta -- git clone "$REPO" "$APP_DIR"
fi
runuser -u narta -- bash -c "cd $APP_DIR && npm ci && npm run build"

# Akun admin pertama (password acak dicetak sekali; dilewati jika email sudah ada)
runuser -u narta -- bash -c "cd $APP_DIR && set -a && . $ENV_FILE && set +a && SEED_USERS='$ADMIN_NAME:$ADMIN_EMAIL:ALL:admin' npm run seed"

cat > /etc/systemd/system/narta.service <<UNIT
[Unit]
Description=Narta Dev
After=network.target

[Service]
User=narta
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=/usr/bin/npm start -- -H 127.0.0.1 -p 3000
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now narta
systemctl restart narta

cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	reverse_proxy 127.0.0.1:3000
}
CADDY
systemctl reload caddy || systemctl restart caddy

# Firewall: hanya SSH, HTTP, HTTPS
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# Backup harian database (14 salinan terakhir)
cat > /etc/cron.daily/narta-backup <<'CRON'
#!/bin/sh
set -e
mkdir -p /var/backups/narta
sqlite3 /opt/narta/data/narta-ops.db ".backup '/var/backups/narta/narta-ops-$(date +%F).db'"
ls -1t /var/backups/narta/*.db | tail -n +15 | xargs -r rm --
CRON
chmod 755 /etc/cron.daily/narta-backup

echo
echo "Selesai. Buka https://$DOMAIN (sertifikat HTTPS butuh DNS $DOMAIN mengarah ke server ini)."
