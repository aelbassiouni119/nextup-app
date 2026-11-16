#!/usr/bin/env bash
# Runs the dev server so a phone on the same Wi-Fi can open it.
# The phone must reach this Mac: same network, and the network must let devices talk to
# each other (many university and guest networks do not; a phone hotspot does).
#
# Not available this way, because browsers require HTTPS for them: passkeys (hidden gallery),
# push notifications, camera scanning, installing with offline support.
set -euo pipefail

IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)
if [ -z "$IP" ]; then
  echo "No Wi-Fi address found. Connect this Mac to a network first." >&2
  exit 1
fi

export DEV_PHONE_HOST="$IP"
export NEXT_PUBLIC_SUPABASE_URL="http://$IP:55321"
export NEXT_PUBLIC_APP_URL="http://$IP:3210"

echo
echo "  On your phone, open:  http://$IP:3210"
echo
# Or scan this with the phone camera.
node -e 'require("qrcode").toString(process.argv[1], { type: "terminal", small: true }, (error, code) => console.log(error ? "" : code))' "http://$IP:3210" || true
exec npx next dev --port 3210 --hostname 0.0.0.0
