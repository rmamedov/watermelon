#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

HOST="${HOST:-}"
USER="${USER:-root}"
PORT="${PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/wind-game}"
APP_PORT="${APP_PORT:-8787}"
STATE_DIR="${STATE_DIR:-/var/lib/wind-game}"
PASSWORD="${PASSWORD:-}"
STRICT_HOST_KEY_CHECKING="${STRICT_HOST_KEY_CHECKING:-accept-new}"

if [[ -z "$HOST" ]]; then
  cat <<'MSG'
Error: HOST is required.

Example:
  HOST="203.0.113.10" USER="root" ./scripts/deploy-fullstack-existing-droplet.sh
MSG
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm is required."
  exit 1
fi

if ! command -v ssh >/dev/null 2>&1; then
  echo "Error: ssh is required."
  exit 1
fi

if ! command -v scp >/dev/null 2>&1; then
  echo "Error: scp is required."
  exit 1
fi

if [[ -n "$PASSWORD" ]] && ! command -v sshpass >/dev/null 2>&1; then
  echo "Error: sshpass is required when PASSWORD is provided."
  exit 1
fi

npm run build >/dev/null

BUNDLE_TAR="$(mktemp /tmp/wind-game-fullstack.XXXXXX.tar.gz)"
cleanup() {
  rm -f "$BUNDLE_TAR"
}
trap cleanup EXIT

tar -czf "$BUNDLE_TAR" dist backend config package.json package-lock.json

echo "Uploading bundle to ${USER}@${HOST}:${PORT} ..."
if [[ -n "$PASSWORD" ]]; then
  sshpass -p "$PASSWORD" scp \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -o PubkeyAuthentication=no \
    -o PreferredAuthentications=password \
    -P "$PORT" \
    "$BUNDLE_TAR" \
    "${USER}@${HOST}:/tmp/wind-game-fullstack.tar.gz"
else
  scp \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -P "$PORT" \
    "$BUNDLE_TAR" \
    "${USER}@${HOST}:/tmp/wind-game-fullstack.tar.gz"
fi

REMOTE_CMD='set -euo pipefail
if ! command -v nginx >/dev/null 2>&1; then
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y nginx
fi
if ! command -v node >/dev/null 2>&1; then
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs npm
fi

mkdir -p "${REMOTE_DIR}"
rm -rf "${REMOTE_DIR}"/*
tar -xzf /tmp/wind-game-fullstack.tar.gz -C "${REMOTE_DIR}"
chown -R www-data:www-data "${REMOTE_DIR}"
mkdir -p "${STATE_DIR}"
chown -R www-data:www-data "${STATE_DIR}"

cat > /etc/systemd/system/wind-game-backend.service <<SYSTEMD
[Unit]
Description=Wind Game Backend Service
After=network.target

[Service]
Type=simple
WorkingDirectory=${REMOTE_DIR}
ExecStart=/usr/bin/node ${REMOTE_DIR}/backend/server.js
Environment=PORT=${APP_PORT}
Environment=GAME_STATE_PERSISTENCE=true
Environment=GAME_STATE_FILE=${STATE_DIR}/game-state.json
Environment=GAME_STATE_FLUSH_DEBOUNCE_MS=0
Restart=always
RestartSec=3
User=www-data
Group=www-data

[Install]
WantedBy=multi-user.target
SYSTEMD

systemctl daemon-reload
systemctl enable wind-game-backend
systemctl restart wind-game-backend

SITE_FILE="/etc/nginx/sites-available/default"
ENABLED_DEFAULT="/etc/nginx/sites-enabled/default"
FIRST_ENABLED="$(find /etc/nginx/sites-enabled -maxdepth 1 -type l 2>/dev/null | head -n1 || true)"

if [[ ! -e "$ENABLED_DEFAULT" && -n "$FIRST_ENABLED" ]]; then
  SITE_FILE="$(readlink -f "$FIRST_ENABLED")"
fi

cat > "$SITE_FILE" <<NGINX
server {
  listen 80 default_server;
  listen [::]:80 default_server;

  server_name _;
  root ${REMOTE_DIR}/dist;
  index index.html;

  location /api/events {
    proxy_pass http://127.0.0.1:${APP_PORT};
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_read_timeout 3600;
    proxy_send_timeout 3600;
    proxy_buffering off;
    proxy_cache off;
  }

  location /api {
    proxy_pass http://127.0.0.1:${APP_PORT};
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
  }

  location / {
    try_files \$uri \$uri/ /index.html;
  }

  location ~* \.(js|css|png|jpg|jpeg|svg|ico|webp)$ {
    expires 7d;
    add_header Cache-Control "public, max-age=604800, immutable";
  }
}
NGINX

if [[ ! -e "$ENABLED_DEFAULT" ]]; then
  ln -sf "$SITE_FILE" /etc/nginx/sites-enabled/wind-game
fi

nginx -t
systemctl enable nginx
systemctl restart nginx

curl -fsS "http://127.0.0.1:${APP_PORT}/api/bootstrap?userId=healthcheck" >/dev/null
rm -f /tmp/wind-game-fullstack.tar.gz
'

echo "Deploying fullstack app on remote host..."
if [[ -n "$PASSWORD" ]]; then
  sshpass -p "$PASSWORD" ssh \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -o PubkeyAuthentication=no \
    -o PreferredAuthentications=password \
    -p "$PORT" \
    "${USER}@${HOST}" \
    "REMOTE_DIR='${REMOTE_DIR}' APP_PORT='${APP_PORT}' STATE_DIR='${STATE_DIR}' bash -se" <<< "$REMOTE_CMD"
else
  ssh \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -p "$PORT" \
    "${USER}@${HOST}" \
    "REMOTE_DIR='${REMOTE_DIR}' APP_PORT='${APP_PORT}' STATE_DIR='${STATE_DIR}' bash -se" <<< "$REMOTE_CMD"
fi

echo "Checking external HTTP status..."
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://${HOST}" || true)"

mkdir -p deploy
cat > deploy/last-deploy-existing-droplet.txt <<META
HOST=$HOST
USER=$USER
PORT=$PORT
REMOTE_DIR=$REMOTE_DIR
APP_PORT=$APP_PORT
URL=http://$HOST
DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
HTTP_CODE=$HTTP_CODE
META

echo "Done. URL: http://${HOST} (HTTP $HTTP_CODE)"
