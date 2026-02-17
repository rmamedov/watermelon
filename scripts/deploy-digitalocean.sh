#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

APP_NAME="${APP_NAME:-breath-wind-hero}"
REGION="${REGION:-nyc3}"
SIZE="${SIZE:-s-1vcpu-1gb}"
IMAGE="${IMAGE:-ubuntu-24-04-x64}"

if ! command -v doctl >/dev/null 2>&1; then
  echo "Error: doctl is not installed."
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm is required."
  exit 1
fi

if ! doctl account get >/dev/null 2>&1; then
  if [[ -n "${DO_TOKEN:-}" ]]; then
    doctl auth init -t "$DO_TOKEN" >/dev/null
  else
    cat <<'MSG'
Error: DigitalOcean auth is missing.

Provide token in env and rerun:
  DO_TOKEN="dop_v1_xxx" ./scripts/deploy-digitalocean.sh
MSG
    exit 1
  fi
fi

npm run build >/dev/null

DIST_TAR="$(mktemp /tmp/wind-game-dist.XXXXXX.tar.gz)"
DIST_B64="$(mktemp /tmp/wind-game-dist.XXXXXX.b64)"
USER_DATA_FILE="$(mktemp /tmp/wind-game-cloudinit.XXXXXX.yaml)"

cleanup() {
  rm -f "$DIST_TAR" "$DIST_B64" "$USER_DATA_FILE"
}
trap cleanup EXIT

tar -C dist -czf "$DIST_TAR" .
base64 "$DIST_TAR" > "$DIST_B64"

{
  cat <<'YAML_HEAD'
#cloud-config
package_update: true
packages:
  - nginx
write_files:
  - path: /tmp/site.tar.gz
    permissions: "0644"
    encoding: b64
    content: |
YAML_HEAD
  sed 's/^/      /' "$DIST_B64"
  cat <<'YAML_TAIL'
  - path: /etc/nginx/sites-available/default
    permissions: "0644"
    content: |
      server {
        listen 80 default_server;
        listen [::]:80 default_server;

        server_name _;
        root /var/www/wind-game;
        index index.html;

        location / {
          try_files $uri $uri/ /index.html;
        }

        location ~* \.(js|css|png|jpg|jpeg|svg|ico|webp)$ {
          expires 7d;
          add_header Cache-Control "public, max-age=604800, immutable";
        }
      }
runcmd:
  - mkdir -p /var/www/wind-game
  - tar -xzf /tmp/site.tar.gz -C /var/www/wind-game
  - chown -R www-data:www-data /var/www/wind-game
  - rm -f /tmp/site.tar.gz
  - systemctl enable nginx
  - systemctl restart nginx
YAML_TAIL
} > "$USER_DATA_FILE"

DROPLET_NAME="${APP_NAME}-$(date +%Y%m%d%H%M%S)"

echo "Creating droplet: $DROPLET_NAME"
DROPLET_ID="$(doctl compute droplet create "$DROPLET_NAME" \
  --region "$REGION" \
  --size "$SIZE" \
  --image "$IMAGE" \
  --user-data-file "$USER_DATA_FILE" \
  --wait \
  --format ID \
  --no-header | tr -d '[:space:]')"

if [[ -z "$DROPLET_ID" ]]; then
  echo "Error: failed to create droplet."
  exit 1
fi

PUBLIC_IP="$(doctl compute droplet get "$DROPLET_ID" --format PublicIPv4 --no-header | tr -d '[:space:]')"

if [[ -z "$PUBLIC_IP" ]]; then
  echo "Error: droplet created, but IP is empty."
  exit 1
fi

echo "Droplet ID: $DROPLET_ID"
echo "IP: $PUBLIC_IP"
echo "Waiting for Nginx to become ready..."

READY=0
for _ in $(seq 1 60); do
  STATUS="$(curl -s -o /dev/null -w '%{http_code}' "http://$PUBLIC_IP" || true)"
  if [[ "$STATUS" == "200" ]]; then
    READY=1
    break
  fi
  sleep 3
done

mkdir -p deploy
cat > deploy/last-deploy.txt <<META
DROPLET_NAME=$DROPLET_NAME
DROPLET_ID=$DROPLET_ID
PUBLIC_IP=$PUBLIC_IP
URL=http://$PUBLIC_IP
REGION=$REGION
SIZE=$SIZE
IMAGE=$IMAGE
DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
META

if [[ "$READY" == "1" ]]; then
  echo "Deployed: http://$PUBLIC_IP"
else
  echo "Droplet is created, but HTTP check did not return 200 yet."
  echo "Try in 1-2 minutes: http://$PUBLIC_IP"
fi
