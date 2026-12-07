# Web app (PWA) — design

Date: 2026-12-07
Status: draft for approval

## 1. Intent

RMC wants the bus stand MIS usable from a browser as well as from the Android phone app. A web
app that installs to the home screen (a PWA) lets the counter officer work from any phone or
computer without side-loading an APK, and gives the admin a proper desktop screen for the day
view, corrections and master data.

The phone app stays. For now both clients are kept, and both talk to the same backend on Render
(`https://bus-stand-backend.onrender.com`) using the same sync contract
(`backend/docs/sync-contract.md`).

## 2. Goals, non-goals, anti-goals

**Goals**
- One web app, `web/` in this repository, with both sides: the counter screens for the Officer
  login and the admin screens for the Admin login, chosen by the role the server returns.
- The counter side works with no connection: entries, new buses and new officers are saved in
  the browser and pushed when a connection returns, with the same results and rules as the phone.
- Installable on Android Chrome and desktop Chrome/Edge; usable in any current browser.
- Admin screens laid out for a desktop browser as well as a phone.
- The same look as the phone app, from one shared design system.

**Non-goals**
- The dashboard (still deferred).
- Ticket booking, payment split, per-officer logins (unchanged product decisions).
- Replacing the phone app.
- Sharing code with the phone app. The chosen approach copies the logic (section 4).
- Hindi or other languages now (strings go through i18n so they can be added).

**Anti-goals** (would make it a failure even if it "works")
- An entry typed at the counter is lost because the tab closed, the browser cleared storage or
  the push failed.
- The web app and the phone app disagree on a rule the server enforces (money, business date,
  edit/void eligibility, limits), so one client accepts what the other refuses.
- The admin can change data while offline and believe it saved.
- Any page loads code or fonts from a third-party host.

## 3. Constraints

- Backend unchanged apart from CORS (section 7). No new endpoints.
- Money is integer paise everywhere outside the database; never a float.
- Business date is the IST date; the clock rules in the contract (section 6) apply as written.
- IDs are UUIDv7 made on the device; every update and void carries a fresh `opId`.
- Login is the shared officer account and the admin account; `deviceId` is required.
- Render free static hosting; the API on the free plan sleeps after 15 minutes idle and takes
  30–60 s to wake.
- No secrets in git; no AI attribution in any document or commit.

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Separate React web app; copy the phone app's logic (money, business date, ids, keys, limits, errors, entry input, sync engine) and swap SQLite for IndexedDB. | Fastest start, web-native UI. Two copies of the sync and money rules can drift; mitigated by running both against `shared/test-vectors.json` and by a sync-contract checklist in review. |
| B | Expo for web from the phone app's codebase. | Least duplication on paper, but SQLite on the web needs a WASM add-on and special headers, there is no background sync on the web, and it would share whatever crashes the phone app today. |
| C | Separate web UI plus a shared TypeScript package used by both apps. | One copy of the rules, but an extra refactor of the phone app first. |

The user chose **A**.

## 5. What the user decided

- Both sides (counter and admin) in one web app, routed by role.
- Same Render backend.
- Phone app stays for now.
- Approach A.
- A design system is produced for it, and an implementation plan with a model per task.

## 6. Design

### 6.1 Stack (builder's call, proposed)

React 19 + TypeScript (strict) + Vite; `vite-plugin-pwa` (Workbox) for the service worker and
manifest; React Router; Dexie over IndexedDB; Zustand for session and duty state; i18next;
plain CSS with CSS custom properties generated from the design system tokens (no UI kit);
Vitest + Testing Library + msw for unit and component tests; Playwright for end-to-end tests
including offline. Inter is self-hosted.

Testing: unit and component tests against msw; Playwright end-to-end runs against msw by
default (including going offline and coming back), plus an optional run against a real API
started from `backend/docker-compose.yml`. A `web` job is added to the existing CI workflow.

### 6.2 Screens

The screens follow the existing design canvas: the "Bus Stand MIS" design artifact
(10 artboards: Main, Duty, Today, By bus, New entry, Add bus, Entry detail, Admin day, Admin
edit, Admin manage), with a copy of its files in the workspace at `design/project/*.dc.html`.
The design system (6.8) is a deliverable made first, before any UI task.

Counter (Officer role), matching the design canvas:
- **Login** (shared with admin).
- **Duty** — choose or add the officer on duty; required before entering.
- **Today** — today's entries with day totals (tickets, amount), sync badge per entry, and the
  phone-date banner when the device clock is more than 5 minutes off the server's.
- **By bus** — entries grouped by bus with per-bus totals.
- **New entry** — bus search (add bus inline), tickets, amount in rupees with paise, officer.
- **Add bus** — registration and intrastate/interstate.
- **Entry detail** — view; edit or void with a reason while the entry's business date is the
  device's IST today.

Admin (Admin role), desktop-first, still usable on a phone:
- **Day view** — pick a date, see every entry with totals, including voided ones.
- **Correct entry** — edit or void any entry with a mandatory reason; shows its audit history.
- **Manage** — buses (fix registration/type), officers (fix names), the officer password,
  and rejected items from pushes.

### 6.3 Offline model (counter)

- IndexedDB tables mirror the phone app's: buses, officers, entries, outbox, key-value.
- Every change writes the local row and its outbox item in one IndexedDB transaction.
- Sync runs: on app start, on the browser's `online` event, after each save, every 60 s while a
  tab is open, and through the Background Sync API where the browser supports it (Chromium).
  One sync at a time per browser, across tabs (Web Locks API, with a fallback).
- Push in chunks of 200; results handled exactly as the contract's status table says
  (applied, merged → remap ids, rejected → kept and flagged for admin, retry on 503).
  Pull after push; pull never overwrites a row that still has a pending outbox item.
- The app asks for persistent storage (`navigator.storage.persist()`) after first login and
  shows a warning on the Today screen if the browser refuses it.
- Unsynced items are visible: a count in the header and a per-entry badge.
- The outbox belongs to the browser, not to a login. Signing out, an expired refresh token or
  tokens revoked by an officer-password change clear only the tokens; pending items stay and are
  pushed after the next officer sign-in. Signing out with pending items shows a warning but is
  never blocked.
- If an admin signs in on a browser that holds pending counter items, the admin screens show a
  notice ("N counter entries on this device are waiting to sync — sign in as the counter to send
  them"); the admin session never pushes them.

### 6.4 Admin model

Admin calls the admin endpoints directly; nothing is queued. The admin API has no separate
written contract: `backend/src/RmcBusStand.Api/Admin/AdminController.cs` and the phone app's
`mobile/src/repos/adminRepo.ts` (with its tests) are the contract to follow. With no connection the admin
screens show an offline state and disable saving.

### 6.5 Sessions

- Access token in memory; refresh token and `deviceId` in IndexedDB (there is no secure store
  in a browser). Refresh follows the contract, including the 60-second lost-response retry.
- A strict Content-Security-Policy (self only, plus the API origin for `connect-src`) limits what
  injected script could do with the stored token.
- The officer stays signed in for the 30-day refresh window, like the phone.

### 6.6 Updates

The service worker precaches the built app. A new version is downloaded in the background and
applied when the user taps "Update" in a banner, never in the middle of an entry form.

### 6.7 Shared rules

The copied logic keeps the phone app's tests. The web test suite reads
`shared/test-vectors.json` (key normalisation and business-date cases) so both clients are
checked against the same data.

### 6.8 Design system

Tokens and components taken from the phone app's theme and the design canvas: colours (accent
`#0B5CAD`, ink `#111827`, background `#F5F6F8`, danger, warning, success and their soft tints,
dark admin header `#1F2937`), Inter with tabular figures for money and counts, 14 px card
radius, 56 px primary buttons and 44 px minimum touch targets. Extended for the web with focus
rings, hover states, a desktop layout grid for admin, and table styles for the day view. It is
published as a Design System artifact and exported into `web/` as CSS custom properties.

## 7. Backend change

Made in `backend/` in this repository and mirrored to the `bus-stand-backend` repository the
same way as the earlier backend changes (the backend-only branch pushed to that repo's `main`).

Add CORS: allowed origins from configuration (`Cors__AllowedOrigins`, comma-separated), methods
GET/POST/PUT, headers `Authorization` and `Content-Type`, no credentials (the app sends bearer
tokens, not cookies). Preflight responses are cached. Local development uses
`http://localhost:5173`; the production origin is the static site's address, set in Render once
the site exists. Unknown origins get no CORS headers. With
no origins configured, CORS stays off, as today.

## 8. Hosting

A Render static site: build `npm ci && npm run build` in `web/`, publish `web/dist`, a rewrite of
every path to `/index.html`, `Cache-Control: no-cache` on `index.html`, `sw.js` and the manifest,
long caching on hashed assets, and the CSP header. `VITE_API_BASE_URL` is set at build time.

## 9. Known limits to state to RMC

- iPhone (Safari) has no Background Sync and may clear a website's data after weeks unused unless
  the app is added to the home screen. Android Chrome is the supported counter device.
- On Render's free plan the first request after 15 idle minutes waits for the API to wake;
  entries are saved locally regardless, and sync retries.

## 10. Left to the builder

- Library versions, folder layout inside `web/`, component boundaries.
- Exact retry and back-off timings within the contract's rules.
- Copy text beyond what the canvas shows.

## 11. Open

- Which GitHub repository the web app is deployed from (the backend now lives in its own repo),
  and so its final address. Needed at deploy time, not before; CORS and the CSP read it from
  configuration.
