#!/usr/bin/env bash
# Writes .env.local from the running local Supabase stack.
set -euo pipefail
cd "$(dirname "$0")/.."

status="$(supabase status -o env 2>/dev/null)"
value() { echo "$status" | grep "^$1=" | head -1 | cut -d= -f2- | tr -d '"'; }

bootstrap="owner@test.dev"
if [ -f .env.local ]; then
  existing="$(grep '^BOOTSTRAP_EMAIL=' .env.local | cut -d= -f2- || true)"
  [ -n "$existing" ] && bootstrap="$existing"
fi

cat > .env.local <<ENV
NEXT_PUBLIC_SUPABASE_URL=$(value API_URL)
NEXT_PUBLIC_SUPABASE_ANON_KEY=$(value ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$(value SERVICE_ROLE_KEY)
NEXT_PUBLIC_APP_URL=http://localhost:3000
BOOTSTRAP_EMAIL=$bootstrap
MAILPIT_URL=$(value MAILPIT_URL)
DATABASE_URL=$(value DB_URL)
ENV
echo "Wrote .env.local (bootstrap email: $bootstrap)"
