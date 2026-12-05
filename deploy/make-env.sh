#!/usr/bin/env bash
# Creates .env.prod for docker-compose.oracle.yml on the VM.
#   bash deploy/make-env.sh
# Finds the VM's public IP, makes the free https name <ip-with-dashes>.sslip.io,
# generates the database password and app secret, and asks for the Gemini key
# (typed hidden - it is only written to .env.prod, which git ignores).
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f .env.prod ]; then
  echo ".env.prod already exists - delete it first if you want a new one." >&2
  exit 1
fi

IP=$(curl -fsS https://ifconfig.me || curl -fsS https://api.ipify.org)
DOMAIN="${IP//./-}.sslip.io"
DB_PASS=$(openssl rand -hex 24)
SECRET=$(openssl rand -hex 32)

read -r -s -p "Paste your Gemini API key (hidden): " GEMINI_KEY
echo
[ -n "$GEMINI_KEY" ] || { echo "No key given." >&2; exit 1; }

umask 077
cat > .env.prod <<EOF
SITE_DOMAIN=${DOMAIN}

POSTGRES_PASSWORD=${DB_PASS}
DATABASE_URL=postgresql+asyncpg://postgres:${DB_PASS}@postgres:5432/shiftdb

SECRET_KEY=${SECRET}
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=15
REFRESH_TOKEN_EXPIRE_DAYS=7
ENVIRONMENT=production

VITE_API_URL=https://${DOMAIN}/api
BACKEND_CORS_ORIGINS=["https://${DOMAIN}"]
COOKIE_SECURE=true

GEMINI_API_KEY=${GEMINI_KEY}
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_LIVE_MODEL=gemini-3.8-live
GEMINI_LIVE_VOICE=Despina
EOF

echo "Created .env.prod"
echo "Your app will be at: https://${DOMAIN}"
