#!/usr/bin/env bash
# Installs the WordPlay word backend next to other sites on an Ubuntu/Debian server with nginx.
#
#   sudo bash setup.sh words.example.com
#
# Expects pb_migrations/, pb_hooks/ and words.json in the same folder as this script.
# Adds one system user, one service and one nginx site; other sites and services are left alone.
# Run it again with another address to add that one too; the first keeps working.
# Safe to run again: it updates the program and adds missing words, and keeps existing data.
set -euo pipefail

VERSION=0.40.6
PORT=8090
APP=/opt/wordplay
DATA=/var/lib/wordplay
SERVICE=wordplay
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOMAIN="${1:-}"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

# --- Checks: nothing is changed until all of these pass ---------------------------------------------

say "Checking the server"
[[ $EUID -eq 0 ]] || die "run this with sudo."
[[ "$DOMAIN" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || die "usage: sudo bash setup.sh words.example.com"
for item in pb_migrations pb_hooks words.json; do
    [[ -e "$HERE/$item" ]] || die "$item is missing next to this script."
done
for tool in nginx certbot curl unzip systemctl runuser sha256sum; do
    command -v "$tool" >/dev/null || die "$tool is not installed."
done
case "$(uname -m)" in
    x86_64) ARCH=amd64; SHA=0e1f609158ed945f809f8a02ae012aa0427129c66ebb63c1aee76f2c0309373f ;;
    aarch64) ARCH=arm64; SHA=d22c66ceb67ca92b7d767f36d826e848a276bcfa3c197ead20bf87c42208984f ;;
    *) die "unsupported processor $(uname -m)." ;;
esac
nginx -t 2>/dev/null || die "the current nginx configuration has errors. Fix those first (nginx -t)."
getent ahosts "$DOMAIN" >/dev/null || die "$DOMAIN doesn't point anywhere yet. Add its DNS record first."
if ! systemctl is-active --quiet "$SERVICE" && ss -Hltn "sport = :$PORT" | grep -q .; then
    die "port $PORT is already used by something else."
fi
# One file per address, so a second address can be added later while the first keeps working.
if [[ -d /etc/nginx/sites-enabled ]]; then
    SITE="/etc/nginx/sites-available/wordplay-$DOMAIN"
    LINK="/etc/nginx/sites-enabled/wordplay-$DOMAIN"
else
    SITE="/etc/nginx/conf.d/wordplay-$DOMAIN.conf"
    LINK=""
fi

# --- Program ----------------------------------------------------------------------------------------

say "Installing PocketBase $VERSION"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ZIP="pocketbase_${VERSION}_linux_${ARCH}.zip"
curl -fsSL -o "$TMP/$ZIP" "https://github.com/pocketbase/pocketbase/releases/download/v${VERSION}/${ZIP}"
echo "$SHA  $TMP/$ZIP" | sha256sum -c --quiet - || die "the download doesn't match its published checksum."
unzip -oq "$TMP/$ZIP" pocketbase -d "$TMP"

id "$SERVICE" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin "$SERVICE"
systemctl stop "$SERVICE" 2>/dev/null || true
install -d -m 755 "$APP"
install -d -m 750 -o "$SERVICE" -g "$SERVICE" "$DATA"
install -m 755 "$TMP/pocketbase" "$APP/pocketbase"
rm -rf "$APP/pb_migrations" "$APP/pb_hooks"
cp -r "$HERE/pb_migrations" "$HERE/pb_hooks" "$APP/"
install -m 644 "$HERE/words.json" "$APP/words.json"
chown -R root:root "$APP"
chmod -R u=rwX,go=rX "$APP"

FLAGS=(--dir "$DATA" --migrationsDir "$APP/pb_migrations" --hooksDir "$APP/pb_hooks" --publicDir "$APP/pb_public")

say "Creating the table and adding words"
cd "$DATA"
runuser -u "$SERVICE" -- "$APP/pocketbase" migrate up "${FLAGS[@]}"
runuser -u "$SERVICE" -- "$APP/pocketbase" import-words "$APP/words.json" "${FLAGS[@]}"

# --- Service ----------------------------------------------------------------------------------------

say "Starting the service"
cat > "/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=WordPlay word backend (PocketBase)
After=network.target

[Service]
User=$SERVICE
Group=$SERVICE
WorkingDirectory=$DATA
ExecStart=$APP/pocketbase serve --http 127.0.0.1:$PORT --automigrate=false --hooksWatch=false ${FLAGS[*]}
Restart=always
RestartSec=5
# Other apps on this server come first: cap memory, yield CPU, and be the first to go if memory runs out.
Environment=GOMEMLIMIT=200MiB
MemoryMax=300M
CPUWeight=50
OOMScoreAdjust=500
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --quiet "$SERVICE"
systemctl restart "$SERVICE"
LOCAL="http://127.0.0.1:$PORT/api/collections/words/records?perPage=1"
for _ in $(seq 20); do
    curl -fsS -o /dev/null "$LOCAL" 2>/dev/null && break
    sleep 1
done
curl -fsS -o /dev/null "$LOCAL" || die "the service didn't start. See: journalctl -u $SERVICE -n 50"

# --- Web address ------------------------------------------------------------------------------------

# An existing site file is kept, because certbot has added the HTTPS settings to it.
if [[ ! -e "$SITE" ]]; then
    say "Adding the nginx site"
    ZONE="wordplay_${DOMAIN//[^a-z0-9]/_}"
    cat > "$SITE" <<EOF
limit_req_zone \$binary_remote_addr zone=$ZONE:1m rate=10r/s;

server {
    listen 80;
    server_name $DOMAIN;

    # Only reading words is public. The dashboard is reached through SSH.
    location /api/collections/words/records {
        limit_except GET { deny all; }
        limit_req zone=$ZONE burst=40 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        gzip on;
        gzip_proxied any;
        gzip_types application/json;
    }

    location / {
        return 404;
    }
}
EOF
    [[ -z "$LINK" ]] || ln -sfn "$SITE" "$LINK"
    if ! nginx -t; then
        rm -f "$SITE" ${LINK:+"$LINK"}
        die "nginx rejected the new site, so it was removed. Your other sites weren't touched."
    fi
    systemctl reload nginx
fi

say "Setting up HTTPS"
certbot --nginx -d "$DOMAIN" --redirect --keep-until-expiring

say "Checking https://$DOMAIN"
curl -fsS -o /dev/null "https://$DOMAIN/api/collections/words/records?perPage=1" ||
    die "the service runs, but https://$DOMAIN doesn't answer yet. Check the DNS record and any cloud firewall."
printf '\nDone. Other running services were not restarted; nginx was only reloaded.\n'
