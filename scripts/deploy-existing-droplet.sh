#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

HOST="${HOST:-}"
USER="${USER:-root}"
PORT="${PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/wind-game}"
SETUP_NGINX="${SETUP_NGINX:-true}"
PASSWORD="${PASSWORD:-}"
STRICT_HOST_KEY_CHECKING="${STRICT_HOST_KEY_CHECKING:-accept-new}"

if [[ -z "$HOST" ]]; then
  cat <<'MSG'
Error: HOST is required.

Example:
  HOST="203.0.113.10" USER="root" ./scripts/deploy-existing-droplet.sh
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

DIST_TAR="$(mktemp /tmp/wind-game-dist.XXXXXX.tar.gz)"
cleanup() {
  rm -f "$DIST_TAR"
}
trap cleanup EXIT

tar -C dist -czf "$DIST_TAR" .

echo "Uploading build to ${USER}@${HOST}:${PORT} ..."
if [[ -n "$PASSWORD" ]]; then
  sshpass -p "$PASSWORD" scp \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -o PubkeyAuthentication=no \
    -o PreferredAuthentications=password \
    -P "$PORT" \
    "$DIST_TAR" \
    "${USER}@${HOST}:/tmp/wind-game-dist.tar.gz"
else
  scp \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -P "$PORT" \
    "$DIST_TAR" \
    "${USER}@${HOST}:/tmp/wind-game-dist.tar.gz"
fi

if [[ "$SETUP_NGINX" == "true" ]]; then
  REMOTE_CMD='set -euo pipefail
if ! command -v nginx >/dev/null 2>&1; then
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y nginx
fi
mkdir -p "${REMOTE_DIR}"
rm -rf "${REMOTE_DIR}"/*
tar -xzf /tmp/wind-game-dist.tar.gz -C "${REMOTE_DIR}"
chown -R www-data:www-data "${REMOTE_DIR}"
cat > /etc/nginx/sites-available/default <<NGINX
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
  root ${REMOTE_DIR};
  index index.html;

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
systemctl enable nginx
systemctl restart nginx
rm -f /tmp/wind-game-dist.tar.gz
'
else
  REMOTE_CMD='set -euo pipefail
mkdir -p "${REMOTE_DIR}"
rm -rf "${REMOTE_DIR}"/*
tar -xzf /tmp/wind-game-dist.tar.gz -C "${REMOTE_DIR}"
rm -f /tmp/wind-game-dist.tar.gz
'
fi

echo "Deploying on remote host..."
if [[ -n "$PASSWORD" ]]; then
  sshpass -p "$PASSWORD" ssh \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -o PubkeyAuthentication=no \
    -o PreferredAuthentications=password \
    -p "$PORT" \
    "${USER}@${HOST}" \
    "REMOTE_DIR='${REMOTE_DIR}' bash -se" <<< "$REMOTE_CMD"
else
  ssh \
    -o StrictHostKeyChecking="$STRICT_HOST_KEY_CHECKING" \
    -o UserKnownHostsFile="$HOME/.ssh/known_hosts" \
    -p "$PORT" \
    "${USER}@${HOST}" \
    "REMOTE_DIR='${REMOTE_DIR}' bash -se" <<< "$REMOTE_CMD"
fi

echo "Checking HTTP status..."
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://${HOST}" || true)"

mkdir -p deploy
cat > deploy/last-deploy-existing-droplet.txt <<META
HOST=$HOST
USER=$USER
PORT=$PORT
REMOTE_DIR=$REMOTE_DIR
SETUP_NGINX=$SETUP_NGINX
URL=http://$HOST
DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
HTTP_CODE=$HTTP_CODE
META

echo "Done. URL: http://${HOST} (HTTP $HTTP_CODE)"
