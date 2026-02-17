#!/usr/bin/env bash
set -euo pipefail

DOMAIN="${1:?DOMAIN argument required}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/wind-game}"
APP_PORT="${APP_PORT:-8787}"

export DEBIAN_FRONTEND=noninteractive

apt-get update -y
apt-get install -y certbot python3-certbot-nginx

cat > /etc/nginx/sites-available/default <<NGINX
server {
  listen 80 default_server;
  listen [::]:80 default_server;

  server_name ${DOMAIN};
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

  location ~* \\.(js|css|png|jpg|jpeg|svg|ico|webp)$ {
    expires 7d;
    add_header Cache-Control "public, max-age=604800, immutable";
  }
}
NGINX

nginx -t
systemctl reload nginx

certbot --nginx \
  -d "$DOMAIN" \
  --agree-tos \
  --register-unsafely-without-email \
  --non-interactive \
  --redirect

nginx -t
systemctl reload nginx
systemctl is-active wind-game-backend
