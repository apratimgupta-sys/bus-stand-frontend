# BUS MIS web app on RSCCL (`/bus-mis/`)

The app is built for `/bus-mis/` (`VITE_BASE_PATH=/bus-mis/`) and calls the API on the same site (`VITE_API_BASE_URL=/bus-mis`, so login is `/bus-mis/api/auth/login`). nginx serves it from `/var/www/bus-mis/` and passes `/bus-mis/api/` to the API on `127.0.0.1:5081`. The API side is in the backend repo under `deploy/rsccl/`.

| File | What it is |
| --- | --- |
| `bus-mis.nginx.conf` | The locations to include in the site's server block. |
| `bus-mis-headers.nginx.conf` | The security headers (CSP and others), included by each location. |
| `build-web.sh` | Builds and checks a release tarball (Node 22). |
| `publish.sh` | On the server: copies a build into `/var/www/bus-mis/` without changing its permissions. |
| `check.sh` | Checks the site through nginx. |

## nginx, once

```bash
sudo install -m 644 bus-mis.nginx.conf /etc/nginx/snippets/bus-mis.conf
sudo install -m 644 bus-mis-headers.nginx.conf /etc/nginx/snippets/bus-mis-headers.conf
# add inside the existing server { } block for the site:   include snippets/bus-mis.conf;
sudo nginx -t && sudo systemctl reload nginx
```

`bus-mis.conf` does the following:

- **Redirect:** `/bus-mis` goes to `/bus-mis/`.
- **API:** `/bus-mis/api/` goes to the API (`^~`, ahead of any regex location), so it never gets the app's page.
- **App:** everything else under `/bus-mis/` is served from `/var/www/bus-mis/`, with `index.html` for browser routes.
- **Caching:**
  - `/bus-mis/assets/` (hashed files): `immutable`.
  - The page, `sw.js` and the manifest: `no-cache`, so clients pick up each release.
- **Security headers:** the API is on the same origin, so the CSP's `connect-src` is just `'self'`.

## Each release

From the frontend repo's root on your Mac, then on the server:

```bash
deploy/rsccl/build-web.sh                 # -> deploy/rsccl/out/bus-mis-web-<commit>.tar.gz
scp deploy/rsccl/out/bus-mis-web-<commit>.tar.gz <server>:
sudo ./publish.sh bus-mis-web-<commit>.tar.gz # on the server
./check.sh                                    # through local nginx: SITE=http://127.0.0.1 HOST=<server_name>
SITE=https://<host> ./check.sh                # then from outside
```

`build-web.sh` refuses to package a build that isn't scoped to `/bus-mis/`. It checks:

- the asset and icon URLs in `index.html`,
- the manifest's `id`, `start_url` and `scope`,
- the service worker's base,
- the service worker's registration path.

`publish.sh` never copies the staging folder's mode onto the live folder. It uses `rsync` without `-a`, so new files get 644 and new folders 755, and existing ones keep their mode. This avoids a repeat of the 403 that `rsync -a` once caused with a 700 staging folder. It also uploads the new hashed files before the new `index.html`, and checks that nginx's user (`WEB_USER`, default `www-data`) can read the result.

`check.sh` checks:

- the redirect,
- the page and its no-cache and CSP headers,
- a hashed asset,
- two direct links,
- `sw.js` and the manifest,
- the API's `/health` (directly on its port),
- that `/bus-mis/api/` reaches the API for both an unknown path and a wrong login.

## In a browser, after the first publish

The app starts in Hindi (see Language below), so the labels here are the Hindi ones, with the English in brackets.

1. **Sign in:** open `https://<host>/bus-mis`. It should land on `/bus-mis/`. Sign in as the officer login and pick an officer.
2. **Service worker scope:** DevTools → Application → Service workers shows the scope as `https://<host>/bus-mis/`.
3. **Offline save:** turn the network off (DevTools, or airplane mode on a phone) and save a pass. Reload `/bus-mis/pass`: the app still opens and shows **इंटरनेट नहीं · 1 बाकी** (Offline · 1 waiting).
4. **Sync:** turn the network back on. It should reach **सब भेज दिया** (All synced), and the pass shows in the admin's **रोज़ का रिकॉर्ड** (Daily record).

## Language

The RSCCL build starts in Hindi: `build-web.sh` sets `VITE_DEFAULT_LANGUAGE=hi`. To build one that starts in English, run `VITE_DEFAULT_LANGUAGE=en deploy/rsccl/build-web.sh`.

This is only for a device that has not chosen. Each phone or computer remembers its own choice (the हिंदी | English switch on sign-in, "Who is on duty?" and Settings), and a new release does not change it. After an update, a device already in use that never chose shows the build's language.
