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

`npm run test:e2e` builds the app and serves it on port 4173 (Ticket Entries on) and 4174 (off) with a fake API origin (`e2e/mockApi.ts`, which also speaks the v2 sync, fees, passes, shifts, deposits, the dashboard and the CSV export), so it needs no backend. The dashboard answers are computed from the passes the specs seed, so the CSV fee sum is checked against the Collection tile for real. Playwright downloads its own Chromium by default. To use a local Chrome instead, set `PLAYWRIGHT_CHROME_PATH`, for example `PLAYWRIGHT_CHROME_PATH=/usr/bin/google-chrome npm run test:e2e`.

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

## Hindi and English

The whole app switches between Hindi and English with the हिंदी | English switch on the sign-in page, the "Who is on duty?" page and Settings. It works offline, and each phone or computer remembers its own choice, also after sign-out. `VITE_DEFAULT_LANGUAGE` (below) only sets what a device shows before anyone chooses; the RSCCL build (`deploy/rsccl/build-web.sh`) sets `hi`.

The end-to-end walk through every screen (`e2e/languageWidths.spec.ts`) also saves screenshots when `HINDI_SHOTS` names a folder.

## Vehicle Pass

The app has two modules, switched at the top of the home screen: **Ticket Entries** (bus, tickets, amount) and **Vehicle Pass** (a fee for every vehicle that passes). The vehicle list is separate from the bus list.

- **Counter flow:** Vehicle Pass, New pass. Pick the vehicle type first (large tiles); the fee shows read-only. The registration is optional: left empty, Save pass stores the pass with no vehicle (shown as "No number" in lists, blank in the CSV), with the chosen type's fee. When typed, vehicles already listed appear as suggestions (any type, each with its listed type), and a number not on the list is added as a new vehicle with that type when the pass is saved. If the vehicle is listed under another type, a "Listed as ..." dialog asks: "Change to ..." relists it (and saves the pass), "Keep ..." saves the pass with the listed type. Save pass keeps the screen for the next vehicle and confirms with a toast; Cancel goes back to the list. It is saved on the device first and uploads when online, like ticket entries, so it works offline (a relist uploads as a `setType` op).
- **Format check:** the registration is checked, and a new number is stored in its canonical form (upper case, no spaces, serial padded to 4 digits). Numbers saved before keep the spelling they were typed in; lookups match any spelling (JH01AB123 = JH01AB0123), on the device and on the server alike (shared vectors in `shared/test-vectors.json`). An unknown format shows "Check the number" with "Use anyway"; editing the text asks again. The admin's Vehicles tab and pass correction use the same check. Supported formats: state series (JH01AB1234), BH series, vintage, temporary, trade certificate, armed forces, diplomatic and old short numbers.
- **Fee list:** the fee comes from the fee list for the vehicle's type and is stored on the pass. A later fee change never alters passes already made. If the device has never synced, New pass stays off ("Sync once to load the fees").
- **Void:** the officer can void a pass on the same day, with a reason. After the day only the admin can correct or void it.
- **Shifts:** Morning is before 13:00 IST, Evening is from 13:00 IST. Every entry and pass belongs to one shift, by the same time its business date comes from. Tests that depend on the shift must fix the clock (see `e2e/vehiclePass.spec.ts`).
- **Settings (counter and admin):** the fee per vehicle type, upcoming changes and the full history (who, when, what changed). Change fee takes a type, a new fee and a date (today or later). You can also add a vehicle type or deactivate one. Settings needs the internet; nothing there is queued.
- **Admin Daily record:** a module switch, and a Shift summary for both modules: expected cash (tickets plus passes), the deposit, and the difference. The admin records a deposit per shift. If records change afterwards (a late offline upload, a correction), the shift shows "Changed since deposit" with the amount, so the difference never moves silently.
- **Fee differs:** a pass whose fee is not the fee list's fee for its date carries a "Fee differs" flag, and the admin's pass list can show only those. The admin corrects passes (type, registration, fee, void) with a reason. Manage has a Vehicles tab.

**Backend requirement.** This needs the backend with the v2 sync (vehicles, passes, fee list, shifts) and the new admin endpoints: `GET /api/admin/passes`, `PUT /api/admin/passes/{id}`, `POST /api/admin/passes/{id}/void`, `GET /api/admin/passes/{id}/audit`, `GET /api/admin/vehicles`, `PUT /api/admin/vehicles/{id}`, `GET /api/admin/shifts`, `POST /api/admin/deposits` and `PUT /api/admin/deposits/{id}`, plus `GET /api/fees` and `POST /api/fees/changes` for both roles. The admin dashboard also needs `GET /api/admin/dashboard` and `GET /api/admin/passes/export`, and the API must expose `Content-Disposition` to the web origin (it does; the CSV file name comes from it). See `../backend/docs/sync-contract.md`, section 7. Deploy that backend before this web app.

## Admin dashboard

`/admin/dashboard` is the admin's home screen (`/admin` redirects to it). The Daily record is one link away in the header, and clicking a day or a shift on the dashboard opens it. It needs the internet; nothing is queued.

- **Period:** Today, Yesterday, Last 7 days (the default), Last 30 days, This month, Last month, or a custom from-to. The latest date is today (IST), the earliest is 1 Jan 2020, and a range is at most 366 days. The figures are compared with the previous period of the same length, which ends the day before the range starts.
- **Tiles:** Collection (fees of passes that are not voided), Passes, Deposited, and Short / excess (the sum of differences over the shifts that have a deposit), each with its change on the previous period. A note counts the shifts with nothing deposited yet.
- **Charts and tables:** Collection over time (a bar per day, week or month, with passes as a line), By vehicle type, Busy hours (India time), Cash vs deposits, By officer, and Issues (voids and passes where the fee differs, latest 20). Each chart can be shown as a table. A day bar opens that day's Daily record, and a week or month bar narrows the range to it.
- **Voided passes** are left out of every total and chart and are counted under Issues.
- **Filters:** Vehicle type (several), Shift, and Officer (several). Vehicle type and Officer narrow the passes, so the tiles, charts and tables follow them. **Deposits belong to a shift, not to a type or an officer**, so Deposited, Short / excess and Cash vs deposits follow only the Shift filter. While a type or officer filter is on, the screen says "Deposits ignore type and officer filters". Clear resets the three filters and keeps the period.
- **Link state:** the period and filters live in the address (`?range=7d`, or `from` and `to`, plus `type`, `shift` and `officer`), so Back, reload and a shared link keep them.
- **Ticket Entries:** with the backend's `Features__TicketEntries` off, expected cash is passes only. With it on (and `VITE_TICKET_ENTRIES` on in the web build), Collection shows a Tickets figure and Deposited shows the Expected cash, as in the Daily record.
- **Download CSV** saves the passes of the current period and filters as `passes_<from>_<to>.csv`. It opens in Excel (UTF-8 with a BOM). Voided passes are included, marked Voided, so the file's Active rows add up to the Collection tile. Columns: Date, Time (IST), Shift, Registration, Vehicle type, Fee (₹) with 2 decimals, Fee differs (Yes/No), Status (Active/Voided), Void reason, Officer, Pass ID. Rows run by date, then time.

**Timing.** The server adds the figures up in the database. Measured on a 2-vCPU Postgres 16 with 2,000 passes a day, for a 366-day range with no filter:

| History in the database | Response time |
| --- | --- |
| 1 year | about 420–460 ms |
| 2 years (the previous year is full too) | about 650–740 ms |

Shorter ranges are quicker: Today 17 ms, 7 days 21 ms, 30 days 64 ms, 182 days 272 ms. The target is under 500 ms. It holds for the first year, but **it is not met once about two years of history exist**, and Render's free plan will be slower than this machine. Nothing was measured on Render itself. If the year view feels slow, use a shorter range; see `../backend/README.md` for the numbers and what can be done.

## Environment variables

| Variable | Used by | Purpose | Example |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Build (Vite) | Base URL of the backend API. Baked into the bundle at build time. The client appends `/api/...`, so a same-site path works too. | `http://localhost:8080` in dev, `https://bus-stand-backend.onrender.com` on Render, `/bus-mis` on RSCCL |
| `VITE_BASE_PATH` | Build (Vite) | Where the app is served. Sets the asset URLs, the router's base, the service worker's fallback page, scope and API exclusion, and the manifest's `id`, `start_url` and `scope`. A build is only correct at its own path. | unset (`/`) on Render, `/bus-mis/` on RSCCL |
| `VITE_TICKET_ENTRIES` | Build (Vite) | `true` shows the Ticket Entries module (counter list and forms, Daily record module switch, Buses tab, tickets line in the shift summary). Unset or anything else: only Vehicle Pass is shown, and the counter starts on `/pass`. Ticket code, local data and sync are unchanged either way. Keep it equal to the backend's `Features__TicketEntries`, which decides whether tickets count in the expected cash. | unset (off) |
| `VITE_DEFAULT_LANGUAGE` | Build (Vite) | Language of a device that has not chosen one: `hi` or `en`. A choice made on a device is kept in its `localStorage` (`busstand.language`) and wins over this. Unset or any other value: `en`. `deploy/rsccl/build-web.sh` sets `hi` unless the environment says otherwise. | unset (`en`) on Render, `hi` on RSCCL |

## Hindi word check

A Hindi speaker checks the Hindi text from a sheet with each English text beside its Hindi:

```sh
npm run language:export                        # writes ./language-sheet.csv
npm run language:import -- language-sheet.csv  # reads the Correction column back into src/i18n/hi.json
```

- **Save the sheet as "CSV UTF-8"** (Excel: Save As, then "CSV UTF-8 (Comma delimited)"). Plain "CSV" saves Hindi as question marks, and the import refuses that. Semicolon- or tab-separated files are read too.
- Fill only the Correction column. Rows can be removed or reordered: only the rows present are read. Blank rows are skipped.
- To check a text that starts with `=`, `+`, `-` or `@`, type an apostrophe first, or format the column as Text. A spreadsheet error such as `#NAME?` is refused.
- The export refuses to overwrite a sheet that has a correction in it. Export to another file name, or add `--force` to overwrite it.
- The import is all or nothing. It refuses the whole sheet, and lists every problem, when a key is unknown, a key appears twice with different corrections, the placeholders differ from English, a correction has `<` or `>`, a line break, a tab, `$t(` or unbalanced braces, or a heading is missing. A damaged sheet (not UTF-8, or Hindi turned into question marks) is refused even with `--force`. A Hindi cell that no longer matches `hi.json` is refused unless you add `--force`.
- An import with no corrections changes nothing. Corrections are cleaned on import: text is set to NFC, no-break spaces become normal spaces, and zero-width spaces and byte order marks are removed (zero-width joiners and non-joiners stay).

The sheet file is git-ignored.

## Design system

The styles come from the "Bus Stand MIS Design System":

- `design/tokens.json` holds the design tokens. Change tokens here first.
- `npm run tokens` regenerates `src/styles/tokens.css` (the CSS variables) from `design/tokens.json`. The output is committed.
- `design/bundle.css` is the design system's component stylesheet, copied from the design system as it is. It is never generated; do not overwrite it with the tokens output.

## Known limits

- **iPhone Safari** has no Background Sync. Safari may clear a site's data after several weeks unused, unless the app is added to the home screen. Android Chrome is the supported counter device.
- **Render free plan:** the first request after 15 idle minutes waits 30–60 s for the API to wake up. Entries are saved locally regardless, and sync retries.
