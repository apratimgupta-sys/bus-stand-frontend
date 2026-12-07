# Web app (PWA) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser app in `web/` that does everything the phone app does (counter entry offline, admin corrections online) against the same Render backend, installable as a PWA.

**Architecture:** React + Vite single-page app. The counter side keeps its data in IndexedDB (Dexie) and syncs through a port of the phone app's sync engine; a Workbox service worker precaches the app and runs Background Sync where the browser has it. The admin side calls the admin API directly. Look and feel come from the Bus Stand MIS design system (tokens + `ds-` CSS classes).

**Tech Stack:** Node 22, TypeScript strict, React 19 (same major as the phone app), Vite, vite-plugin-pwa (injectManifest), Workbox, React Router, Dexie, Zustand, i18next, uuidv7, Vitest + Testing Library + fake-indexeddb + msw, Playwright — each the current stable release at scaffold time, pinned exactly. Backend: .NET 10 (CORS only).

**Spec:** `docs/superpowers/specs/2026-12-07-web-pwa-design.md`. Also binding: `backend/docs/sync-contract.md` (wire contract), the design system artifact "Bus Stand MIS Design System" (copied into `web/design/` in Task 2), and the design canvas (`design/project/*.dc.html`, the "Bus Stand MIS" design artifact).

## Global Constraints

- All app code in `web/`; the only change outside it is Task 1 (`backend/`) and Task 12 (`.github/workflows/ci.yml`, `render.yaml` note).
- Money is integer paise in every variable, IndexedDB row and request; rupee text only at the edges via `parseRupeesToPaise` / `formatPaise`. Never `parseFloat` on money.
- Business date = IST date (`istDate`), UTC+05:30 fixed.
- IDs: UUIDv7 from `newId()`; every update and void carries a fresh `opId`, and the outbox row id IS the opId.
- Limits exactly as `mobile/src/core/limits.ts`: tickets ≤ 10000, amount ≤ 10_000_000_000 paise, reg ≤ 20, name ≤ 80, reason ≤ 500, password ≥ 8.
- `REQUEST_TIMEOUT_MS = 20_000`; `PUSH_CHUNK = 200`; clock banner when |offset| > 5 minutes; refresh lost-response retry within 60 s, per contract §1.
- API origin only from `import.meta.env.VITE_API_BASE_URL`; no request, script, font or style from any other host. Inter is self-hosted (`@fontsource-variable/inter`).
- UI uses only `web/src/styles/tokens.css` variables and `ds-` classes from `web/design/bundle.css`; no hard-coded colours.
- User-facing strings come from `web/src/i18n/en.json`; where the phone app has the same string (`mobile/src/i18n/en.json`), copy it verbatim.
- Signing out never deletes the outbox; an admin session never pushes counter items (spec 6.3).
- Shared vectors: web tests read `../shared/test-vectors.json`.
- Commits: conventional prefixes (`feat(web):`, `test(web):`, `fix(api):`), no AI attribution or co-author trailers in commits or files.
- Every task ends with `npm run typecheck && npm test` green in `web/` (Task 1: `dotnet test` in `backend/`).

## Review Focus

1. **Tab closed or browser killed mid-save** — the entry row and its outbox row must be written in one Dexie transaction; after reopening, the entry is listed as waiting and is pushed exactly once. Test owned by Task 4 (`entryRepo.add writes row and outbox atomically`) and Task 11 (e2e reload).
2. **Two tabs open on one device** — only one sync runs at a time (Web Locks), and a retried item reuses its opId. Tests in Task 6 (`two schedulers in one origin never push concurrently`).
3. **Amount typing** — `126,50` must not become ₹12,650, `1,26,500` is accepted, `126.505` is refused. Port of the phone app's money tests in Task 3, plus a form test in Task 9.
4. **Midnight and wrong clocks** — at IST midnight Today switches date without reload; an entry from yesterday can no longer be edited at the counter; a device clock 12 minutes off shows the banner. Tests in Task 8 and Task 9 with a fake clock.
5. **App update while typing** — a new service worker never reloads the page by itself; the Update banner applies it only on tap, and an in-progress form survives until then. Test in Task 7 (`update banner waits for user`) and Task 11.

---

## Model allocation

| # | Task | Implementer | Reviewer | Why |
|---|------|-------------|----------|-----|
| 1 | Backend CORS | Sonnet | Sonnet | Small, but security config with tests |
| 2 | Web scaffold + design tokens | Sonnet | Sonnet | Toolchain choices across many config files |
| 3 | Core logic port | Haiku | Sonnet | Copy plus test port; plan carries the exact list |
| 4 | Local database and repos | Sonnet | Sonnet | Sync-to-async port of transactional repos |
| 5 | API client, auth and session | Sonnet | Sonnet | Refresh rules from the contract |
| 6 | Sync engine, outbox and scheduler | **Opus** | **Opus** | The riskiest code: idempotency, remaps, cross-tab locking |
| 7 | PWA shell: service worker, manifest, routing | Sonnet | Sonnet | Workbox injectManifest and update flow |
| 8 | Counter screens: sign-in, duty, today | Sonnet | Sonnet | UI from canvas |
| 9 | Counter screens: new entry, add bus, entry detail | Sonnet | Sonnet | UI with money and date rules |
| 10 | Admin screens | Sonnet | Sonnet | UI over the admin API |
| 11 | End-to-end tests | Sonnet | Sonnet | Playwright offline scenarios |
| 12 | Deploy and CI | Haiku | Sonnet | Config transcription |
| — | Final whole-branch review (incl. security: tokens, CSP, CORS) | — | **Opus** | Cross-cutting |

---

### Task 1: Backend CORS for the web app

**Files:**
- Create: `backend/src/RmcBusStand.Api/Infrastructure/CorsSetup.cs`
- Modify: `backend/src/RmcBusStand.Api/Program.cs` (register + `UseCors` after `UseBusStandForwardedHeaders`, before auth)
- Modify: `backend/README.md` (env table: `Cors__AllowedOrigins`)
- Test: `backend/tests/RmcBusStand.Api.Tests/Infrastructure/CorsTests.cs`

**Interfaces:**
- Produces: config key `Cors:AllowedOrigins` (env `Cors__AllowedOrigins`), comma-separated exact origins; `CorsSetup.AddBusStandCors(IServiceCollection, IConfiguration)`, `CorsSetup.UseBusStandCors(IApplicationBuilder, IConfiguration)`. No origins → CORS not registered (as today).

- [ ] **Step 1: Write the failing tests** (WebApplicationFactory with `Cors:AllowedOrigins = "http://localhost:5173,https://web.example"`)
  - `Preflight_from_allowed_origin_is_allowed`: `OPTIONS /api/sync/push` with `Origin: http://localhost:5173`, `Access-Control-Request-Method: POST`, `Access-Control-Request-Headers: authorization,content-type` → 204, `Access-Control-Allow-Origin == http://localhost:5173`, allow-headers contains `authorization` and `content-type`, `Access-Control-Max-Age` = `600`, no `Access-Control-Allow-Credentials`.
  - `Unknown_origin_gets_no_cors_headers`: same with `Origin: https://evil.example` → no `Access-Control-Allow-Origin`.
  - `Get_from_allowed_origin_carries_header`: `GET /health` with allowed origin → header present.
  - `No_origins_configured_means_no_cors`: factory without the key → preflight has no `Access-Control-Allow-Origin`.
  - `Unauthorized_response_still_has_cors_header`: `GET /api/admin/entries` without token from allowed origin → 401 with `Access-Control-Allow-Origin` (so the browser can read the 401).
- [ ] **Step 2:** `cd backend && dotnet test --filter CorsTests` → FAIL.
- [ ] **Step 3:** Implement with `AddCors` named policy `web`: `WithOrigins(...)`, `WithMethods("GET","POST","PUT")`, `WithHeaders("Authorization","Content-Type")`, `SetPreflightMaxAge(TimeSpan.FromMinutes(10))`; trim entries, ignore empties; reject an entry that is `*` or has a path (throw at startup with a clear message).
- [ ] **Step 4:** `dotnet test` → all green.
- [ ] **Step 5:** Commit `feat(api): CORS for the web app, origins from configuration`. The controller mirrors this commit onto the `backend-standalone` branch for the `bus-stand-backend` repo.

### Task 2: Web scaffold and design tokens

**Files:**
- Create: `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/index.html`, `web/.gitignore`, `web/.env.example` (`VITE_API_BASE_URL=http://localhost:8080`), `web/eslint.config.js`
- Create: `web/design/tokens.json`, `web/design/bundle.css` (exact copies of the design system's `project/tokens.json` and `project/components/bundle.css`), `web/scripts/tokens-to-css.mjs`, `web/src/styles/tokens.css` (generated, committed), `web/src/styles/app.css`
- Create: `web/src/main.tsx`, `web/src/App.tsx` (placeholder "Bus Stand MIS" heading in `ds-root`)
- Test: `web/test/tokens.test.ts`, `web/test/setup.ts`

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `preview`, `typecheck` (`tsc -b --noEmit`), `test` (`vitest run`), `test:e2e` (`playwright test`), `tokens` (`node scripts/tokens-to-css.mjs`), `lint`. Path alias `@/` → `web/src/`. Vitest env `jsdom`, setup file imports `fake-indexeddb/auto` and `@testing-library/jest-dom/vitest`.
- Produces: CSS variables named exactly as tokens (`--accent`, `--space-3-5`, `--radius-xl`, `--font-sans`, …).

- [ ] **Step 1: Failing test** `tokens.test.ts`: running `tokensToCss(tokensJson)` returns text containing `--accent: #0b5cad;`, `--intra-ink: var(--ink-2);`, `--space-3-5: 14px;`, `--radius-pill: 999px;`, `--font-sans: Inter Variable, Inter, system-ui` … and the committed `src/styles/tokens.css` equals a fresh generation (drift check).
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Scaffold with exact versions pinned in `package.json` (no ranges wider than `~`); `tokens-to-css.mjs` exports `tokensToCss(json): string` and writes the file when run; colour aliases `{x}` become `var(--x)`; `--font-sans` puts `"Inter Variable"` first. `app.css` imports `@fontsource-variable/inter`, `./tokens.css`, `../../design/bundle.css`; `html, body, #root` get `ds-root` styling and `min-height: 100dvh`.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run build` → green; the built `index.html` references no external host (`grep -E "https?://" dist/index.html` finds nothing but the API placeholder).
- [ ] **Step 5:** Commit `feat(web): scaffold with design system tokens`.

### Task 3: Core logic port

**Files:**
- Create: `web/src/core/{money,businessDate,ids,keys,limits,errors,busType,display,entryInput}.ts` copied from `mobile/src/core/` with React Native imports removed (`react-native-get-random-values` not needed; `crypto.getRandomValues` is native).
- Test: `web/test/core/{money,businessDate,ids,vectors,entryInput}.test.ts` ported from `mobile/test/core/*.test.ts` (Jest → Vitest: `jest.fn` → `vi.fn`, fake timers → `vi.useFakeTimers`).

**Interfaces:**
- Produces (unchanged signatures): `parseRupeesToPaise(s: string): number | null`, `formatPaise(p: number): string`, `groupIndian(d: string): string`, `istDate(utc: Date): string`, `msUntilNextIstMidnight(utc: Date): number`, `addDays(date: string, n: number): string`, `newId(): string`, `regKey(s)`, `nameKey(s)`, the `MAX_*` constants, `ValidationError`, `DayLockedError`, `NotFoundError`, `BusType`, display helpers, `ticketsError`, `amountError`.

- [ ] **Step 1:** Copy the tests first; add `vectors.test.ts` reading `../../../shared/test-vectors.json` (regKey, nameKey, business-date cases) exactly as the mobile one does.
- [ ] **Step 2:** `npm test -- core` → FAIL (modules missing).
- [ ] **Step 3:** Copy the modules; only import paths and the RNG change.
- [ ] **Step 4:** `npm test -- core` → PASS, including `parseRupeesToPaise("126,50") === null`, `parseRupeesToPaise("1,26,500") === 12650000`, `parseRupeesToPaise("126.505") === null`.
- [ ] **Step 5:** Commit `feat(web): core money, date, id and key rules from the phone app`.

### Task 4: Local database and repos (Dexie)

**Files:**
- Create: `web/src/db/schema.ts` (types), `web/src/db/client.ts` (Dexie subclass `BusStandDb`, `openDb(name = 'busstand')`), `web/src/db/kvKeys.ts` (copy of mobile keys)
- Create: `web/src/repos/{busRepo,officerRepo,entryRepo,dutyRepo,validate}.ts`
- Create: `web/src/repos/outboxWrite.ts` (only `enqueue(tx, kind, payload, now)`; the rest of the outbox is Task 6)
- Test: `web/test/repos/*.test.ts` ported from `mobile/test/repos/{busRepo,officerRepo,entryRepo,dutyRepo}.test.ts`, made async.

**Interfaces:**
- Produces Dexie stores (version 1):
  `buses: 'id, &regKey'`, `officers: 'id, &nameKey'`, `entries: 'id, businessDate, busId, syncState'`, `outbox: 'id, &seq, kind'`, `kv: 'key'`. Row types identical to `mobile/src/db/schema.ts` field names (camelCase; booleans as `boolean`).
- Produces async repos with the phone app's method names and the same validation, each returning Promises: `createBusRepo(db, now)`, `createOfficerRepo(db, now)`, `createEntryRepo(db, now)` (`add(NewEntry)`, `update(id, EntryChanges)`, `void(id, reason)`, `day(date): Promise<DayView>`, `get(id)`), `createDutyRepo(db, onChange)`.
- Produces `enqueue(tx, kind: OutboxKind, payload: object, now: () => Date): Promise<string>` — assigns `seq = max(seq)+1` inside the same `rw` transaction over `outbox`.

- [ ] **Step 1: Failing tests** — the ported repo tests plus:
  - `entryRepo.add writes row and outbox atomically`: make `outbox.add` throw inside the transaction (Dexie hook) → no entry row exists afterwards.
  - `seq is strictly increasing across concurrent adds`: 20 parallel `add` calls → outbox `seq` values are 1..20 with no gaps or duplicates.
  - `update and void get fresh opIds`: two updates of one entry → two outbox rows with different ids, each payload `opId` equal to its row id.
  - `day view totals exclude voided and include pending`.
  - `edit refused after the business date`: entry dated yesterday (fake clock) → `update` rejects with `DayLockedError`.
- [ ] **Step 2:** `npm test -- repos` → FAIL.
- [ ] **Step 3:** Implement. Every write is one `db.transaction('rw', [...tables], ...)`. No `await` of non-Dexie promises inside a transaction (Dexie would commit early).
- [ ] **Step 4:** `npm test -- repos` → PASS.
- [ ] **Step 5:** Commit `feat(web): IndexedDB store and counter repos`.

### Task 5: API client, auth and session

**Files:**
- Create: `web/src/api/apiClient.ts` (port of `mobile/src/core/apiClient.ts` on `fetch` + `AbortController`), `web/src/api/authRepo.ts`, `web/src/state/session.ts`
- Test: `web/test/api/apiClient.test.ts` (port of the mobile one, msw), `web/test/api/authRepo.test.ts`

**Interfaces:**
- Produces `createApiClient(hooks: AuthHooks, opts?: { baseUrl?: string; fetch?: typeof fetch }): ApiClient` with the mobile `AuthHooks`, `ApiClient`, `ApiError`, `NetworkError`, `TokenPair`, `REQUEST_TIMEOUT_MS`.
- Produces `AuthRepo`: `api`, `restore(): Promise<void>`, `login(u, p): Promise<Role>`, `logout(): Promise<{ pending: number }>` (never deletes the outbox; returns how many items stay), `deviceId(): Promise<string>`.
- Produces `useSessionStore` (`'signedOut' | 'officer' | 'admin' | 'expired'`, `ready`). Access token in memory only; refresh token, role and deviceId in `kv`.

- [ ] **Step 1: Failing tests** — ported client tests plus:
  - `refresh retried once with the same token after a lost response` (msw: first refresh connection dropped, second with the same token → 200) per contract §1.
  - `parallel 401s share one refresh`.
  - `request aborts after 20 s` (fake timers) → `NetworkError`.
  - `logout keeps outbox`: two outbox rows, `logout()` → tokens gone from kv, outbox still has 2, result `{ pending: 2 }`.
  - `expired refresh sets session expired but keeps outbox`.
  - `deviceId is created once and reused across openDb`.
- [ ] **Step 2–4:** red → implement → green.
- [ ] **Step 5:** Commit `feat(web): API client and sessions`.

### Task 6: Sync engine, outbox and scheduler

**Files:**
- Create: `web/src/sync/types.ts` (copy), `web/src/sync/outbox.ts` (port of `mobile/src/repos/outbox.ts`: list in seq order, mark results, `remapId(tx, oldId, newId)`), `web/src/sync/syncEngine.ts` (port: `buildPushRequest`, `applyPushResults`, `ingestPull`, `createSyncEngine`), `web/src/sync/syncScheduler.ts`, `web/src/sync/lock.ts`
- Test: `web/test/sync/{syncEngine,syncScheduler,lock}.test.ts` (ports of the mobile tests, plus below)

**Interfaces:**
- Consumes: Task 4 db and `enqueue`; Task 5 `ApiClient`, `useSessionStore`.
- Produces `createSyncEngine({ db, api, deviceId, isOnline?, sessionState?, now? }): { runOnce(): Promise<SyncOutcome> }` — same outcomes as mobile (`done | offline | retry | blocked | stopped`).
- Produces `withSyncLock<T>(fn: () => Promise<T>): Promise<T | 'busy'>` — `navigator.locks.request('busstand-sync', { ifAvailable: true }, …)`; fallback when `navigator.locks` is missing: a lease row in `kv` (`syncLease`, 30 s expiry).
- Produces `createSyncScheduler({ engine, db, now? })` with `start()`, `stop()`, `nudge()`, `runNow(trigger)`, `idle()`, and `useSyncStatus` (`state`, `pendingCount`, `errorCode`, `blocked`, `lastSyncAt`, `clockOffsetMs`). Triggers: `start`, `nudge` (3 s after last save), `reconnect` (window `online`), `interval` (60 s while visible), `backoff`, `background` (service worker).
- Produces `registerBackgroundSync(): Promise<void>` (`registration.sync.register('busstand-sync')` when supported, otherwise no-op).

- [ ] **Step 1: Failing tests** — all mobile engine and scheduler tests ported, plus:
  - `two schedulers in one origin never push concurrently`: two engines on the same db with a slow msw push → push handler sees at most one request in flight; total pushed items = outbox size.
  - `admin session never pushes`: session `admin`, outbox non-empty → `runOnce()` returns `blocked`, no push request.
  - `retry after 503 resends the same opIds`.
  - `merged bus remaps pending entries before they are sent` (port).
  - `pull does not overwrite an entry with a pending outbox item` (port).
  - `clock offset recorded from server Date header` and `> 5 min sets clockWarning`.
  - `lock falls back to kv lease when navigator.locks is undefined`.
- [ ] **Step 2–4:** red → implement → green.
- [ ] **Step 5:** Commit `feat(web): offline sync with cross-tab lock`.

### Task 7: PWA shell — service worker, manifest, routing

**Files:**
- Create: `web/src/sw.ts` (Workbox `precacheAndRoute(self.__WB_MANIFEST)`, `NavigationRoute` to `index.html`, no runtime caching of API calls, `sync` event → `withSyncLock(engine.runOnce)` using the same db/auth modules, `message` `SKIP_WAITING`)
- Create: `web/src/pwa/register.ts` (`registerSW` with `onNeedRefresh` → update store), `web/src/pwa/storage.ts` (`requestPersistence(): Promise<'granted' | 'denied' | 'unsupported'>`), `web/src/components/UpdateBanner.tsx`
- Create: `web/design/app-icon.svg` (the design system's bus icon, stroke `#FFFFFF`, centred on a `#0B5CAD` square with 14/56 corner radius, 512×512 viewBox)
- Create: `web/public/icons/` (192, 512, maskable 512, apple-touch 180) generated by `@vite-pwa/assets-generator` from `web/design/app-icon.svg` (bus icon from the design system on an `accent` square, `radius-xl` corners)
- Modify: `web/vite.config.ts` (VitePWA `strategies: 'injectManifest'`, `registerType: 'prompt'`, manifest: name "Bus Stand MIS", short_name "Bus Stand", `display: standalone`, `start_url: /`, `theme_color #0B5CAD`, `background_color #F5F6F8`, `lang en-IN`)
- Create: `web/src/app/router.tsx` (routes below), `web/src/app/guards.tsx`, `web/src/app/AppProviders.tsx`
- Test: `web/test/app/guards.test.tsx`, `web/test/pwa/updateBanner.test.tsx`, `web/test/pwa/storage.test.ts`

**Interfaces:**
- Routes: `/login`; counter (Officer): `/duty`, `/` (Today, `?view=bus` for By bus), `/entry/new`, `/entry/:id`, `/entry/:id/edit`, `/bus/new`; admin (Admin): `/admin` (Daily record, `?date=YYYY-MM-DD`), `/admin/entry/:id`, `/admin/manage/:tab` (`buses|officers|password|rejected`).
- Guards: signed out → `/login`; officer on `/admin*` → `/`; admin on counter routes → `/admin`; officer with no duty officer → `/duty`.

- [ ] **Step 1: Failing tests**:
  - `update banner waits for user`: simulate `onNeedRefresh` → banner shown, `updateSW` not called until "Update" is clicked; then called with `true`.
  - guards: each redirect above.
  - `requestPersistence` maps `navigator.storage.persist()` true/false/missing.
- [ ] **Step 2–4:** red → implement → green; `npm run build` emits `sw.js` and `manifest.webmanifest`; `npx vite preview` + Chrome devtools Lighthouse "installable" passes (manual check, note result in the report).
- [ ] **Step 5:** Commit `feat(web): installable shell, service worker and routes`.

### Task 8: Counter screens — sign-in, duty, today

**Files:**
- Create: `web/src/screens/LoginScreen.tsx`, `web/src/screens/counter/{DutyScreen,TodayScreen}.tsx`, `web/src/components/{ScreenHeader,SyncBadge,TotalsCard,EntriesList,ByBusList,ClockBanner,StorageBanner,StatusGlyph,Icon}.tsx`, `web/src/i18n/{index.ts,en.json}`
- Test: `web/test/screens/{login,duty,today}.test.tsx` (ported from mobile where they exist)

**Interfaces:**
- Consumes: repos (Task 4), session (Task 5), `useSyncStatus` and scheduler (Task 6), routes (Task 7), design classes from the design system cards Button, Field, ScreenHeader, SyncBadge, Stats, SegmentedControl, EntryRow, StatusGlyph, Banner, Icons.
- Screens follow `design/project/{Main,Duty,Today,ByBus}.dc.html` layout and copy.

- [ ] **Step 1: Failing tests** (ported plus):
  - login: wrong password shows "Username or password is incorrect"; 429 shows the rate-limit text; offline first sign-in shows "No internet. Sign in needs a connection the first time."; officer → `/duty`, admin → `/admin`.
  - today: list newest first, voided struck through, totals exclude voided; badge shows "3 waiting" with 3 outbox items; `ClockBanner` appears when `clockOffsetMs = 12 * 60_000`; `StorageBanner` when persistence denied.
  - `today rolls over at IST midnight`: fake clock 23:59:50 IST → after 15 s the header date is the next day and the list is empty.
  - sign-out with pending items shows the warning dialog and then signs out, outbox intact.
- [ ] **Step 2–4:** red → implement → green.
- [ ] **Step 5:** Commit `feat(web): counter sign-in, duty and today`.

### Task 9: Counter screens — new entry, add bus, entry detail

**Files:**
- Create: `web/src/screens/counter/{NewEntryScreen,EntryDetailScreen,EditEntryScreen,AddBusScreen}.tsx`, `web/src/components/{EntryForm,BusSearchField,AddBusSheet,VoidDialog,DetailCard}.tsx`
- Test: `web/test/screens/{entryForm,entryDetail,addBus}.test.tsx` (ported plus below)

**Interfaces:**
- Consumes: `entryRepo`, `busRepo`, `parseRupeesToPaise`, `ticketsError`, `amountError`, scheduler `nudge()`.
- Screens follow `design/project/{NewEntry,AddBus,EntryDetail}.dc.html`.

- [ ] **Step 1: Failing tests**:
  - `double tap saves once`: two clicks on Save within the same tick → one entry, one outbox row.
  - `126,50 is refused, never saved as ₹12,650`: Save stays disabled and the field shows the phone app's message for that input; `1,26,500` saves 12650000 paise and the preview reads "Will be saved as ₹1,26,500.00"; `126.505` shows "Amount can have at most 2 decimals".
  - `bus search matches ignoring spaces and case` (`jh 01 ab` finds `JH01AB1234`); "Add a new bus" opens the sheet prefilled.
  - `edit and void offered only on the entry's IST date`; yesterday's entry shows "This day is closed. Only an admin can change it."
  - `void requires a reason` and keeps the row listed, struck through.
  - `entry refused by server shows the needs-admin panel` (syncState `needsAdmin`).
- [ ] **Step 2–4:** red → implement → green.
- [ ] **Step 5:** Commit `feat(web): new entry, add bus and entry detail`.

### Task 10: Admin screens

**Files:**
- Create: `web/src/repos/adminRepo.ts` (port of `mobile/src/repos/adminRepo.ts`, same types and `AdminResult`), `web/src/screens/admin/{DailyRecordScreen,CorrectEntryScreen,ManageScreen}.tsx`, `web/src/components/admin/{AdminHeader,DayTable,AdminEntryList,CorrectionForm,HistoryCard,BusesTab,NamesTab,PasswordTab,RejectedTab,PendingCounterNotice,OfflineNotice}.tsx`
- Test: `web/test/screens/admin.test.tsx` (port of mobile admin tests plus below), `web/test/repos/adminRepo.test.ts`

**Interfaces:**
- Consumes: `api` from Task 5 (admin endpoints as in `AdminController.cs`), outbox count from Task 6.
- Layout: below 960px follow `design/project/{AdminDay,AdminEdit,AdminManage}.dc.html`; from 960px the Daily record is a `ds-table` (DataTable card) inside `content-max`, correction opens at `/admin/entry/:id` beside the table on desktop.

- [ ] **Step 1: Failing tests**:
  - day view lists voided rows struck through; totals exclude them; previous/next day buttons change `?date=`.
  - correction requires a reason; 409 shows the conflict text and reloads the entry; save disabled while offline with the offline notice shown.
  - `pending counter notice`: outbox has 3 items under an admin session → notice "3 counter entries on this device are waiting to sync — sign in as the counter to send them".
  - rejected tab lists items from `/api/admin/rejected-items`; officer password change requires ≥ 8 characters and confirms that the counter will be signed out on every device.
  - `desktop shows table`: `window.innerWidth = 1280` (matchMedia mock) → `role="table"` rendered; at 390 → list rows.
- [ ] **Step 2–4:** red → implement → green.
- [ ] **Step 5:** Commit `feat(web): admin daily record, corrections and manage`.

### Task 11: End-to-end tests

**Files:**
- Create: `web/playwright.config.ts` (Chromium only, `webServer: npm run build && npm run preview`, baseURL `http://localhost:4173`), `web/e2e/mockApi.ts` (msw-style route handlers via `page.route` keeping server state in memory), `web/e2e/{counterOffline,admin,update}.spec.ts`
- Create: `web/e2e/realApi.spec.ts` skipped unless `E2E_API_URL` is set (runs against `backend/docker-compose.yml` + the API).

- [ ] **Step 1: Write specs**:
  - `counterOffline`: sign in → set duty → `context.setOffline(true)` → add 3 entries → reload page while offline (app opens from cache, entries listed "waiting") → `setOffline(false)` → badge reaches "All synced" and the mock server holds exactly 3 entries.
  - `two tabs`: open two pages, add one entry in each while online → server receives each entry once.
  - `admin`: admin sign-in → correct an entry with a reason → audit history shows it.
  - `update`: build A, load, swap to build B (`page.route` serving new `sw.js`) → Update banner appears; typed amount in the open form is still there until Update is clicked.
- [ ] **Step 2:** `npm run test:e2e` → green locally and in CI (Task 12).
- [ ] **Step 3:** Commit `test(web): end-to-end offline, admin and update flows`.

### Task 12: Deploy and CI

**Files:**
- Modify: `.github/workflows/ci.yml` — add job `web` (Node 22, `working-directory: web`, `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npx playwright install --with-deps chromium`, `npm run test:e2e`).
- Create: `web/render.yaml.example` (static site: `buildCommand: npm ci && npm run build`, `staticPublishPath: dist`, `rootDir: web`, env `VITE_API_BASE_URL`, routes rewrite `/*` → `/index.html`, headers: `/*` `Content-Security-Policy: default-src 'self'; connect-src 'self' https://bus-stand-backend.onrender.com; img-src 'self' data:; style-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`; `/index.html`, `/sw.js`, `/manifest.webmanifest` `Cache-Control: no-cache`; `/assets/*` `Cache-Control: public, max-age=31536000, immutable`).
- Create: `web/README.md` (run, test, build, deploy steps, env vars, the iPhone limits from spec §9).

- [ ] **Step 1:** Write the files above exactly.
- [ ] **Step 2:** `npm run build` and serve `dist` with the CSP applied (`npx serve` with a `serve.json` carrying the same headers) → no CSP violations in the console on sign-in, Today and admin (manual, note in report).
- [ ] **Step 3:** Commit `chore(web): CI job, static-site config and README`.

**Left open (spec §11):** which GitHub repository the web app deploys from and its final address. At deploy time: create the Render static site from `web/render.yaml.example`, then set `Cors__AllowedOrigins` on the API service to that address.
