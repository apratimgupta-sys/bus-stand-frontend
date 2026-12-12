#!/usr/bin/env bash
# Publishes a web build on RSCCL. Run as root (or a user who may write /var/www/bus-mis):
#   sudo ./publish.sh bus-mis-web-<commit>.tar.gz
# Unpacks into a staging folder, then copies into the live folder without carrying the staging folder's
# permissions over (rsync -a once copied a 700 staging folder onto the live one and nginx answered 403).
# New hashed files go in first, then the rest, so the live index.html never points at a missing file.
set -euo pipefail

tarball="${1:-}"
live="${LIVE_DIR:-/var/www/bus-mis}"
web_user="${WEB_USER:-www-data}"   # the user nginx runs as (ps -o user= -C nginx | sort -u)

[[ -f "$tarball" ]] || { echo "Usage: $0 bus-mis-web-<commit>.tar.gz" >&2; exit 2; }
[[ -d "$live" ]] || { mkdir -p "$live"; chmod 755 "$live"; }

staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
tar -xzf "$tarball" -C "$staging"
[[ -f "$staging/index.html" && -f "$staging/sw.js" ]] || { echo "Not a web build: no index.html or sw.js." >&2; exit 1; }

# Ownership and modes come from the live side: new files 644, new folders 755; existing ones keep theirs.
copy=(rsync -rlt --no-perms --no-owner --no-group --chmod=D755,F644)
"${copy[@]}" "$staging/assets/" "$live/assets/"
"${copy[@]}" --delete-after --delay-updates "$staging/" "$live/"

# nginx must be able to read the folder, the page and the files it loads.
for path in "$live" "$live/index.html" "$live/sw.js" "$live/manifest.webmanifest" "$live/assets"; do
  if ! sudo -u "$web_user" test -r "$path"; then
    echo "$web_user cannot read $path ($(stat -c '%a %U:%G' "$path")); fix the permissions." >&2
    exit 1
  fi
done
echo "Published $(cat "$live/VERSION") to $live ($(stat -c '%a %U:%G' "$live"))."
