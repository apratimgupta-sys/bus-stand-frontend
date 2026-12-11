# Bus Stand MIS — web app

The browser version of the bus stand app, installable as a PWA. Officers record entries at the counter, offline if needed; the admin checks and corrects the day's record. It uses the same backend as the Android app (`https://bus-stand-backend.onrender.com`).

- Design: `docs/design.md`
- Plan: `docs/plan.md`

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

`npm run test:e2e` builds the app and serves it on port 4173 with a fake API origin (`e2e/mockApi.ts`, which also speaks the v2 sync, fees, passes, shifts and deposits), so it needs no backend. Playwright downloads its own Chromium by default. To use a local Chrome instead, set `PLAYWRIGHT_CHROME_PATH`, for example `PLAYWRIGHT_CHROME_PATH=/usr/bin/google-chrome npm run test:e2e`.

## Build

```sh
npm run build     # typecheck, then production build into dist/
npm run preview   # serve dist/ locally
```

## Deploy

The web app deploys as a Render static site.

1. On Render, choose New → Blueprint and pick this repository; Render reads `render.yaml`. Its build command is `npm ci && npm run build`, and it publishes `dist`.
2. Apply the Blueprint. Its `VITE_API_BASE_URL` is `https://bus-stand-backend.onrender.com`.
3. Copy the static site's address once it exists. On the API service (`bus-stand-backend`), set `Cors__AllowedOrigins` to that address, so the browser is allowed to call the API.

The Blueprint also sets the Content-Security-Policy and cache headers, and rewrites every route to `/index.html`.

**Keep two values equal.** The `connect-src` in the Content-Security-Policy header of `render.yaml` must match `VITE_API_BASE_URL`. They are two copies of the same address, and both change together: if only the variable changes, the browser blocks every API request.

## Vehicle Pass

The app has two modules, switched at the top of the home screen: **Ticket Entries** (bus, tickets, amount) and **Vehicle Pass** (a fee for every vehicle that passes). The vehicle list is separate from the bus list.

- **Counter flow:** Vehicle Pass, New pass. Pick the vehicle type first (large tiles); the fee shows read-only. Then type the registration: vehicles already listed appear as suggestions (any type, each with its listed type), and a number not on the list is added as a new vehicle with that type when the pass is saved. If the vehicle is listed under another type, a "Listed as ..." dialog asks: "Change to ..." relists it (and saves the pass), "Keep ..." saves the pass with the listed type. Save pass keeps the screen for the next vehicle and confirms with a toast; Cancel goes back to the list. It is saved on the device first and uploads when online, like ticket entries, so it works offline (a relist uploads as a `setType` op).
- **Format check:** the registration is checked, and a new number is stored in its canonical form (upper case, no spaces, serial padded to 4 digits). Numbers saved before keep the spelling they were typed in; lookups match any spelling (JH01AB123 = JH01AB0123), on the device and on the server alike (shared vectors in `shared/test-vectors.json`). An unknown format shows "Check the number" with "Use anyway"; editing the text asks again. The admin's Vehicles tab and pass correction use the same check. Supported formats: state series (JH01AB1234), BH series, vintage, temporary, trade certificate, armed forces, diplomatic and old short numbers.
- **Fee list:** the fee comes from the fee list for the vehicle's type and is stored on the pass. A later fee change never alters passes already made. If the device has never synced, New pass stays off ("Sync once to load the fees").
- **Void:** the officer can void a pass on the same day, with a reason. After the day only the admin can correct or void it.
- **Shifts:** Morning is before 13:00 IST, Evening is from 13:00 IST. Every entry and pass belongs to one shift, by the same time its business date comes from. Tests that depend on the shift must fix the clock (see `e2e/vehiclePass.spec.ts`).
- **Settings (counter and admin):** the fee per vehicle type, upcoming changes and the full history (who, when, what changed). Change fee takes a type, a new fee and a date (today or later). You can also add a vehicle type or deactivate one. Settings needs the internet; nothing there is queued.
- **Admin Daily record:** a module switch, and a Shift summary for both modules: expected cash (tickets plus passes), the deposit, and the difference. The admin records a deposit per shift. If records change afterwards (a late offline upload, a correction), the shift shows "Changed since deposit" with the amount, so the difference never moves silently.
- **Fee differs:** a pass whose fee is not the fee list's fee for its date carries a "Fee differs" flag, and the admin's pass list can show only those. The admin corrects passes (type, registration, fee, void) with a reason. Manage has a Vehicles tab.

**Backend requirement.** This needs the backend with the v2 sync (vehicles, passes, fee list, shifts) and the new admin endpoints: `GET /api/admin/passes`, `PUT /api/admin/passes/{id}`, `POST /api/admin/passes/{id}/void`, `GET /api/admin/passes/{id}/audit`, `GET /api/admin/vehicles`, `PUT /api/admin/vehicles/{id}`, `GET /api/admin/shifts`, `POST /api/admin/deposits` and `PUT /api/admin/deposits/{id}`, plus `GET /api/fees` and `POST /api/fees/changes` for both roles. See `../backend/docs/sync-contract.md`, section 7. Deploy that backend before this web app.

## Environment variables

| Variable | Used by | Purpose | Example |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Build (Vite) | Base URL of the backend API. Baked into the bundle at build time. | `http://localhost:8080` in dev, `https://bus-stand-backend.onrender.com` in production |
| `VITE_TICKET_ENTRIES` | Build (Vite) | `true` shows the Ticket Entries module (counter list and forms, Daily record module switch, Buses tab, tickets line in the shift summary). Unset or anything else: only Vehicle Pass is shown, and the counter starts on `/pass`. Ticket code, local data and sync are unchanged either way. Keep it equal to the backend's `Features__TicketEntries`, which decides whether tickets count in the expected cash. | unset (off) |

## Design system

The styles come from the "Bus Stand MIS Design System":

- `design/tokens.json` holds the design tokens. Change tokens here first.
- `npm run tokens` regenerates `src/styles/tokens.css` (the CSS variables) from `design/tokens.json`. The output is committed.
- `design/bundle.css` is the design system's component stylesheet, copied from the design system as it is. It is never generated; do not overwrite it with the tokens output.

## Known limits

- **iPhone Safari** has no Background Sync. Safari may clear a site's data after several weeks unused, unless the app is added to the home screen. Android Chrome is the supported counter device.
- **Render free plan:** the first request after 15 idle minutes waits 30–60 s for the API to wake up. Entries are saved locally regardless, and sync retries.
