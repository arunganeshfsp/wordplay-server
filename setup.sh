#!/usr/bin/env bash
# Installs the WordPlay word backend next to other sites on an Ubuntu/Debian server with nginx.
#
#   sudo bash setup.sh words.example.com
#
# Expects pb_migrations/, pb_hooks/, pb_public/ and words.json in the same folder as this script.
# Adds one system user, one service, one nginx site and the wordplay-admin command; other sites and services are left alone.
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
for item in pb_migrations pb_hooks pb_public words.json; do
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
rm -rf "$APP/pb_migrations" "$APP/pb_hooks" "$APP/pb_public"
cp -r "$HERE/pb_migrations" "$HERE/pb_hooks" "$HERE/pb_public" "$APP/"
install -m 644 "$HERE/words.json" "$APP/words.json"
chown -R root:root "$APP"
chmod -R u=rwX,go=rX "$APP"

FLAGS=(--dir "$DATA" --migrationsDir "$APP/pb_migrations" --hooksDir "$APP/pb_hooks" --publicDir "$APP/pb_public")

# Runs PocketBase commands on the live data as the service's own user, e.g. wordplay-admin add-editor.
cat > /usr/local/bin/wordplay-admin <<EOF
#!/bin/sh
cd "$DATA" && exec runuser -u "$SERVICE" -- "$APP/pocketbase" "\$@" ${FLAGS[*]}
EOF
chmod 755 /usr/local/bin/wordplay-admin

say "Updating the tables and adding words"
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

say "Setting up the nginx site"
ZONES=/etc/nginx/conf.d/wordplay-zones.conf
LOCATIONS=/etc/nginx/wordplay-locations.conf
BACKUP="$TMP/nginx-before"
mkdir "$BACKUP"
OURS=("$ZONES" "$LOCATIONS" "$SITE")
for file in /etc/nginx/sites-available/wordplay-* /etc/nginx/conf.d/wordplay-*.conf; do
    [[ ! -f "$file" || "$file" == "$ZONES" || "$file" == "$SITE" ]] || OURS+=("$file")
done
for i in "${!OURS[@]}"; do
    [[ ! -e "${OURS[$i]}" ]] || cp -p "${OURS[$i]}" "$BACKUP/$i"
done
restore_nginx() {
    for i in "${!OURS[@]}"; do
        if [[ -e "$BACKUP/$i" ]]; then cp -p "$BACKUP/$i" "${OURS[$i]}"; else rm -f "${OURS[$i]}"; fi
    done
    [[ -z "$LINK" || -e "$SITE" ]] || rm -f "$LINK"
}

cat > "$ZONES" <<'EOF'
limit_req_zone $binary_remote_addr zone=wordplay_api:1m rate=10r/s;
limit_req_zone $binary_remote_addr zone=wordplay_login:1m rate=6r/m;
limit_req_zone $binary_remote_addr zone=wordplay_join:1m rate=20r/m;
EOF

PROXY="proxy_pass http://127.0.0.1:$PORT;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-Proto \$scheme;
    limit_req_status 429;
    client_max_body_size 64k;
    gzip on;
    gzip_proxied any;
    gzip_types application/json text/css text/javascript application/javascript;"
cat > "$LOCATIONS" <<EOF
# Written by WordPlay's setup.sh, which replaces it on every run.
# Everything not listed here is closed. The admin dashboard is reached through SSH.

# Learners' apps read words; nothing writes to them directly.
location /api/collections/words/records {
    limit_except GET { deny all; }
    limit_req zone=wordplay_api burst=40 nodelay;
    $PROXY
}

# Apps look up their learner group by name. Slowed down so names can't be guessed quickly.
location /api/wordplay/groups/ {
    limit_except GET { deny all; }
    limit_req zone=wordplay_join burst=10 nodelay;
    $PROXY
}

# The word-entry page. PocketBase checks the login and role on every request.
location = /editor {
    return 301 /editor/;
}
location /editor/ {
    limit_except GET { deny all; }
    limit_req zone=wordplay_api burst=40 nodelay;
    add_header Content-Security-Policy "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy no-referrer always;
    add_header Cache-Control no-cache always;
    $PROXY
}
location /api/collections/submissions/records {
    limit_except GET POST PATCH { deny all; }
    limit_req zone=wordplay_api burst=40 nodelay;
    $PROXY
}
location /api/collections/groups/records {
    limit_except GET POST PATCH { deny all; }
    limit_req zone=wordplay_api burst=40 nodelay;
    $PROXY
}
location = /api/wordplay/next-group-name {
    limit_except GET { deny all; }
    limit_req zone=wordplay_api burst=40 nodelay;
    $PROXY
}
location = /api/collections/editors/auth-refresh {
    limit_except POST { deny all; }
    limit_req zone=wordplay_api burst=40 nodelay;
    $PROXY
}
location = /api/collections/editors/auth-with-password {
    limit_except POST { deny all; }
    limit_req zone=wordplay_login burst=5 nodelay;
    $PROXY
}

location / {
    return 404;
}
EOF

if [[ ! -e "$SITE" ]]; then
    cat > "$SITE" <<EOF
server {
    listen 80;
    server_name $DOMAIN;
    include $LOCATIONS;
}
EOF
fi
# Sites from the first version of this script listed the locations inline. Swap those lines for the
# include and keep the rest, because certbot has added the HTTPS settings to it.
for file in "${OURS[@]:2}"; do
    grep -q '# Only reading words is public' "$file" || continue
    awk -v line="    include $LOCATIONS;" '
        /# Only reading words is public/ { print line; skipping = 1 }
        !skipping { print }
        skipping && /^    location \/ \{/ { last = 1 }
        skipping && last && /^    \}/ { skipping = 0; last = 0 }
    ' "$file" > "$TMP/site"
    cat "$TMP/site" > "$file"
done
[[ -z "$LINK" ]] || ln -sfn "$SITE" "$LINK"
if ! nginx -t; then
    restore_nginx
    die "nginx rejected the new settings, so the previous ones were put back. Your other sites weren't touched."
fi
systemctl reload nginx

say "Setting up HTTPS"
certbot --nginx -d "$DOMAIN" --redirect --keep-until-expiring

say "Checking https://$DOMAIN"
curl -fsS -o /dev/null "https://$DOMAIN/api/collections/words/records?perPage=1" ||
    die "the service runs, but https://$DOMAIN doesn't answer yet. Check the DNS record and any cloud firewall."
curl -fsS -o /dev/null "https://$DOMAIN/editor/" || die "words work, but https://$DOMAIN/editor/ doesn't answer."
printf '\nWord-entry page: https://%s/editor/\n' "$DOMAIN"
printf 'Create a login:  wordplay-admin add-editor "Name" email@example.com [approver]\n'
printf '\nDone. Other running services were not restarted; nginx was only reloaded.\n'
