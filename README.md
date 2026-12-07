# Bus Stand MIS — web app

The browser version of the bus stand app, installable as a PWA. Officers record entries at the counter, offline if needed; the admin checks and corrects the day's record. It uses the same backend as the Android app (`https://bus-stand-backend.onrender.com`).

- Design: `../docs/superpowers/specs/2026-12-07-web-pwa-design.md`
- Plan: `../docs/superpowers/plans/2026-12-07-web-pwa.md`

## Requirements

- Node 22

## Run

```sh
npm ci
cp .env.example .env
npm run dev
```

`.env.example` points `VITE_API_BASE_URL` at a backend on `http://localhost:8080`. Change it in `.env` if the API runs elsewhere.

## Test

```sh
npm test          # unit tests (Vitest)
npm run test:e2e  # browser tests (Playwright)
```

`npm run test:e2e` builds the app and serves it on port 4173 with a fake API origin, so it needs no backend. Playwright downloads its own Chromium by default. To use a local Chrome instead, set `PLAYWRIGHT_CHROME_PATH`, for example `PLAYWRIGHT_CHROME_PATH=/usr/bin/google-chrome npm run test:e2e`.

## Build

```sh
npm run build     # typecheck, then production build into dist/
npm run preview   # serve dist/ locally
```

## Deploy

The web app deploys as a Render static site.

1. Copy `render.yaml.example` to the deploy repository's root as `render.yaml`. Its build command is `npm ci && npm run build` with `rootDir: web`, and it publishes `dist`.
2. Create the static site from that Blueprint. Its `VITE_API_BASE_URL` is `https://bus-stand-backend.onrender.com`.
3. Copy the static site's address once it exists. On the API service (`bus-stand-backend`), set `Cors__AllowedOrigins` to that address, so the browser is allowed to call the API.

The Blueprint also sets the Content-Security-Policy and cache headers, and rewrites every route to `/index.html`.

**Keep two values equal.** The `connect-src` in the Content-Security-Policy header of `render.yaml.example` must match `VITE_API_BASE_URL`. They are two copies of the same address, and both change together: if only the variable changes, the browser blocks every API request.

## Environment variables

| Variable | Used by | Purpose | Example |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Build (Vite) | Base URL of the backend API. Baked into the bundle at build time. | `http://localhost:8080` in dev, `https://bus-stand-backend.onrender.com` in production |

## Design system

The styles come from the "Bus Stand MIS Design System":

- `design/tokens.json` holds the design tokens. Change tokens here first.
- `npm run tokens` regenerates `src/styles/tokens.css` (the CSS variables) from `design/tokens.json`. The output is committed.
- `design/bundle.css` is the design system's component stylesheet, copied from the design system as it is. It is never generated; do not overwrite it with the tokens output.

## Known limits

- **iPhone Safari** has no Background Sync. Safari may clear a site's data after several weeks unused, unless the app is added to the home screen. Android Chrome is the supported counter device.
- **Render free plan:** the first request after 15 idle minutes waits 30–60 s for the API to wake up. Entries are saved locally regardless, and sync retries.
