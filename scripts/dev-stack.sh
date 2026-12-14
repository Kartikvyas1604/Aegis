#!/bin/zsh
# Keeps aegis-proxy + a public Cloudflare tunnel alive across crashes.
# Prints the tunnel URL and refreshes .env's EXPO_PUBLIC_PROXY_URL when it changes.
set -e
cd "$(dirname "$0")/.."

PROXY_PORT=8080
CURRENT_URL=""

start_proxy() {
  echo "[stack] starting aegis-proxy"
  (cd aegis-proxy && pnpm start) &
  PROXY_PID=$!
  sleep 8
}

start_tunnel() {
  echo "[stack] starting cloudflared quick tunnel"
  cloudflared tunnel --url "http://localhost:$PROXY_PORT" 2>&1 | while read -r line; do
    if [[ "$line" =~ https://[a-z0-9-]+\.trycloudflare\.com ]]; then
      URL=$(echo "$line" | grep -oE "https://[a-z0-9-]+\.trycloudflare\.com" | head -1)
      if [ -n "$URL" ] && [ "$URL" != "$CURRENT_URL" ]; then
        CURRENT_URL="$URL"
        echo "[stack] TUNNEL URL: $URL"
        # update .env in place
        if grep -q "^EXPO_PUBLIC_PROXY_URL=" .env 2>/dev/null; then
          sed -i '' "s|^EXPO_PUBLIC_PROXY_URL=.*|EXPO_PUBLIC_PROXY_URL=$URL|" .env
        else
          echo "EXPO_PUBLIC_PROXY_URL=$URL" >> .env
        fi
        echo "[stack] .env updated — rebuild/reload the app to pick it up"
      fi
    fi
  done &
  TUNNEL_PID=$!
}

start_proxy
start_tunnel
echo "[stack] dev stack running — Ctrl+C to stop everything"
wait
