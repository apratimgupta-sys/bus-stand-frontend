#!/usr/bin/env bash
# Checks BUS MIS through nginx after a publish or a config change. On the server, against local nginx first:
#   ./check.sh                                  # http://127.0.0.1, Host: localhost
#   SITE=http://127.0.0.1 HOST=<server_name> ./check.sh
#   SITE=https://<public host> ./check.sh       # then from outside
# Checks: the /bus-mis redirect, the page, a hashed asset, a direct link, the manifest and service worker,
# and that /bus-mis/api/ reaches the API (never the app's index.html).
# API_HEALTH (default http://127.0.0.1:5081/health) is the API's own health check on its loopback port.
set -uo pipefail

site="${SITE:-http://127.0.0.1}"
host="${HOST:-}"
args=(-sS --max-time 15)
[[ -n "$host" ]] && args+=(-H "Host: $host")
[[ "$site" == https://127.* || "$site" == https://localhost* ]] && args+=(-k)
failed=0

ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1"; failed=1; }
# head <path>: status, content type, cache control and location, one per line.
head_of() { curl "${args[@]}" -o /dev/null -w '%{http_code}\n%{content_type}\n' -D - "$site$1"; }
status() { curl "${args[@]}" -o /dev/null -w '%{http_code}' "$site$1"; }
header() { curl "${args[@]}" -o /dev/null -D - "$site$1" | tr -d '\r' | awk -v h="$(tr 'A-Z' 'a-z' <<<"$2"):" 'tolower($1)==h{ $1=""; sub(/^ /,""); print; exit }'; }
body() { curl "${args[@]}" "$site$1"; }

[[ "$(status /bus-mis)" == 301 && "$(header /bus-mis Location)" == */bus-mis/ ]] \
  && ok "/bus-mis redirects to /bus-mis/" || bad "/bus-mis should be a 301 to /bus-mis/"

page="$(body /bus-mis/)"
if [[ "$(status /bus-mis/)" == 200 && "$page" == *'src="/bus-mis/assets/'* ]]; then ok "/bus-mis/ is the app"; else bad "/bus-mis/ should be the app's index.html"; fi
[[ "$(header /bus-mis/ Cache-Control)" == *no-cache* ]] && ok "/bus-mis/ is revalidated (no-cache)" || bad "/bus-mis/ needs Cache-Control: no-cache"
[[ -n "$(header /bus-mis/ Content-Security-Policy)" ]] && ok "/bus-mis/ has a Content-Security-Policy" || bad "/bus-mis/ has no Content-Security-Policy"

asset="$(grep -oE '/bus-mis/assets/[^"]+\.js' <<<"$page" | head -1)"
if [[ -n "$asset" && "$(status "$asset")" == 200 && "$(header "$asset" Cache-Control)" == *immutable* ]]; then
  ok "hashed asset $asset is served and cached for good"
else
  bad "hashed asset ${asset:-<none found>} should be 200 with Cache-Control immutable"
fi

for route in /bus-mis/pass /bus-mis/admin/dashboard; do
  [[ "$(status "$route")" == 200 && "$(body "$route")" == *'src="/bus-mis/assets/'* ]] \
    && ok "direct link $route opens the app" || bad "direct link $route should get the app's index.html"
done

[[ "$(status /bus-mis/sw.js)" == 200 && "$(header /bus-mis/sw.js Cache-Control)" == *no-cache* ]] \
  && ok "/bus-mis/sw.js is served and revalidated" || bad "/bus-mis/sw.js should be 200 with no-cache"
manifest="$(body /bus-mis/manifest.webmanifest)"
[[ "$(header /bus-mis/manifest.webmanifest Content-Type)" == application/manifest+json* \
   && "$(jq -r '[.id,.start_url,.scope]|join(" ")' <<<"$manifest" 2>/dev/null)" == "/bus-mis/ /bus-mis/ /bus-mis/" ]] \
  && ok "manifest is scoped to /bus-mis/" || bad "manifest should be application/manifest+json with id, start_url and scope /bus-mis/"

health="$(curl -sS --max-time 15 "${API_HEALTH:-http://127.0.0.1:5081/health}" 2>&1)"
[[ "$health" == Healthy ]] && ok "the API answers ${API_HEALTH:-http://127.0.0.1:5081/health} (Healthy)" \
  || bad "the API's /health should answer Healthy, got: ${health:0:80} (is bus-mis-api running? journalctl -u bus-mis-api)"
unknown="$(status /bus-mis/api/no-such-route)"
[[ "$unknown" =~ ^(401|404)$ && "$(body /bus-mis/api/no-such-route)" != *'<html'* ]] \
  && ok "unknown API paths stay with the API ($unknown), never the app" || bad "/bus-mis/api/no-such-route should be the API's 401/404, got $unknown"
login="$(curl "${args[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"username":"check-sh","password":"x","deviceId":"check-sh"}' "$site/bus-mis/api/auth/login")"
[[ "$login" == 401 ]] && ok "POST /bus-mis/api/auth/login reaches the API (401 for a wrong login)" || bad "login should answer 401 for a wrong login, got $login"

if (( failed )); then echo "Some checks failed."; exit 1; fi
echo "All checks passed. Next: sign in and test offline sync in a browser (see README.md)."
