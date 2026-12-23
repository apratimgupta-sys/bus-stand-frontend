#!/usr/bin/env bash
# Builds the BUS MIS web app for RSCCL (served under /bus-mis/, API at /bus-mis/api/) on a machine with
# Node 22 and npm:   deploy/rsccl/build-web.sh   -> deploy/rsccl/out/bus-mis-web-<commit>.tar.gz
# Then copy the tarball to the server and run publish.sh there.
set -euo pipefail

web_dir="$(cd "$(dirname "$0")/../.." && pwd)"
out_dir="$web_dir/deploy/rsccl/out"
cd "$web_dir"

if [[ -n "$(git status --porcelain -- . 2>/dev/null)" ]]; then
  echo "The web app has uncommitted changes; commit or stash them so the release matches a commit." >&2
  exit 1
fi
commit="$(git rev-parse --short HEAD)"
# Language of a device that has not chosen one: hi or en. To override: VITE_DEFAULT_LANGUAGE=en deploy/rsccl/build-web.sh
export VITE_DEFAULT_LANGUAGE="${VITE_DEFAULT_LANGUAGE:-hi}"
[[ "$VITE_DEFAULT_LANGUAGE" == hi || "$VITE_DEFAULT_LANGUAGE" == en ]] \
  || { echo "VITE_DEFAULT_LANGUAGE must be hi or en, not '$VITE_DEFAULT_LANGUAGE'." >&2; exit 1; }
dist="$(mktemp -d)"
trap 'rm -rf "$dist"' EXIT

npm ci
# Vehicle Pass only (VITE_TICKET_ENTRIES unset), like the API's Features__TicketEntries=false.
VITE_BASE_PATH=/bus-mis/ VITE_API_BASE_URL=/bus-mis npx tsc -b
VITE_BASE_PATH=/bus-mis/ VITE_API_BASE_URL=/bus-mis npx vite build --outDir "$dist" --emptyOutDir

# The build must be scoped to /bus-mis/ throughout.
fail() { echo "Build check failed: $1" >&2; exit 1; }
grep -q 'src="/bus-mis/assets/' "$dist/index.html" || fail "index.html does not load /bus-mis/assets/"
grep -q 'href="/bus-mis/manifest.webmanifest"' "$dist/index.html" || fail "index.html does not link /bus-mis/manifest.webmanifest"
grep -q 'href="/bus-mis/icons/' "$dist/index.html" || fail "index.html icons are not under /bus-mis/icons/"
grep -Eq '"(src|href)="/(assets|icons)/' "$dist/index.html" && fail "index.html has a root /assets or /icons URL"
[[ "$(jq -r '[.id, .start_url, .scope] | join(" ")' "$dist/manifest.webmanifest")" == "/bus-mis/ /bus-mis/ /bus-mis/" ]] \
  || fail "the manifest's id, start_url and scope are not /bus-mis/"
grep -q '/bus-mis/' "$dist/sw.js" || fail "sw.js does not use the /bus-mis/ base"
grep -rq '/bus-mis/sw.js' "$dist/assets" || fail "the app does not register /bus-mis/sw.js"
echo "$commit" > "$dist/VERSION"

mkdir -p "$out_dir"
tarball="$out_dir/bus-mis-web-$commit.tar.gz"
tar -czf "$tarball" -C "$dist" .
echo "Built $tarball"
