import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { translator } from './i18n';
import { API, createMockApi, waitForServiceWorkerControl } from './mockApi';

// The default build (served on 4174, see playwright.config.ts).
test.use({ baseURL: 'http://localhost:4174' });

test('the service worker stores one Devanagari font file, so Hindi works offline', async ({ request }) => {
  const sw = await (await request.get('/sw.js')).text();
  const fonts = [...new Set(sw.match(/[\w-]+\.woff2/g))].map((name) => name.replace(/-[\w-]{8}\.woff2$/, '')).sort();

  expect(fonts).toEqual(['inter-latin-ext-wght-normal', 'inter-latin-wght-normal', 'noto-sans-devanagari-devanagari-wght-normal']);
});

/** Chromium's install offer, which a test browser never makes on its own. */
const offerInstall = (page: Page) =>
  page.evaluate(() => {
    const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    window.dispatchEvent(offer);
  });

const box = async (l: Locator) => (await l.boundingBox())!;
const fits = (l: Locator) => l.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight);
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const width of [360, 390]) {
  test(`sign-in at ${width}px: switch clear of the logo, install buttons in full under the text, in both languages`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto('/login');
    const group = page.getByRole('group', { name: 'भाषा / Language' });
    await offerInstall(page);

    for (const [language, action, later] of [
      ['English', 'Install app', 'Not now'],
      ['हिंदी', 'ऐप इंस्टॉल करें', 'अभी नहीं'],
    ] as const) {
      // The held offer outlives the remount that the change causes.
      await group.getByRole('button', { name: language }).click();

      const tile = await box(page.locator('.app-brand__tile'));
      const seg = await box(group);
      expect(seg.x).toBeGreaterThan(tile.x + tile.width);
      expect(seg.x + seg.width).toBeLessThanOrEqual(width);
      expect(tile.width).toBe(56);

      const text = await box(page.locator('.app-banner-text'));
      for (const name of [action, later]) {
        const button = page.getByRole('button', { name });
        const b = await box(button);
        expect(b.y).toBeGreaterThanOrEqual(text.y + text.height);
        expect(b.x + b.width).toBeLessThanOrEqual(width);
        expect(await fits(button)).toBe(true);
      }
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
  });
}

const hi = translator('hi');
const en = translator('en');
const DEVANAGARI = /[\u0900-\u097F]/;

/** The switch is on sign-in, "Who is on duty?" and Settings; its two labels never change. */
const choose = async (page: Page, label: 'हिंदी' | 'English') => {
  await page.getByRole('group', { name: hi('language.label') }).getByRole('button', { name: label }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', label === 'हिंदी' ? 'hi' : 'en');
};

/** Signs in as the counter and picks the officer, with the app in Hindi. */
async function startDutyInHindi(page: Page) {
  await page.getByLabel(hi('login.username')).fill('counter');
  await page.getByLabel(hi('login.password')).fill('pw-test');
  await page.getByRole('button', { name: hi('login.signIn') }).click();
  await page.getByRole('button', { name: /Rakesh Kumar/ }).click();
  await expect(page.getByRole('link', { name: hi('pass.newPass') })).toBeVisible();
}

/** Closes the tab and opens the app again, as closing and reopening the installed app does. */
async function reopen(context: BrowserContext, page: Page): Promise<Page> {
  await page.close();
  const next = await context.newPage();
  await next.goto('/');
  return next;
}

test('Hindi chosen on sign-in stays after the app is closed and after sign-out', async ({ page, context }) => {
  await createMockApi().install(context);
  await page.goto('/login');
  await expect(page.getByRole('button', { name: en('login.signIn') })).toBeVisible();
  await choose(page, 'हिंदी');

  page = await reopen(context, page);
  await expect(page.getByRole('button', { name: hi('login.signIn') })).toBeVisible();
  await startDutyInHindi(page);

  page = await reopen(context, page);
  await expect(page.getByRole('link', { name: hi('pass.newPass') })).toBeVisible();

  await page.getByRole('button', { name: hi('duty.signOut') }).click();
  await expect(page.getByRole('button', { name: hi('login.signIn') })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
});

test('switching with two passes waiting and while they upload sends each once, with English type names', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  // While `holding`, the server's answer to an upload is kept back, so the upload stays in progress.
  let holding = true;
  let reached = 0;
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await context.route(`${API}/api/sync/push`, async (route) => {
    if (route.request().method() === 'POST' && holding && route.request().postData()?.includes('"passes":[{')) {
      reached++;
      await held;
    }
    await route.fallback();
  });

  await page.goto('/login');
  await choose(page, 'हिंदी');
  await startDutyInHindi(page);
  await waitForServiceWorkerControl(page);
  await context.setOffline(true);

  for (const type of ['types.tempo', 'types.goodsVehicle']) {
    await page.getByRole('link', { name: hi('pass.newPass') }).click();
    await page.getByRole('radio', { name: hi(type), exact: true }).check();
    await page.getByRole('button', { name: hi('pass.save') }).click();
    await expect(page.getByRole('status').filter({ hasText: hi(type) })).toBeVisible();
    await page.getByRole('button', { name: hi('pass.cancel') }).click();
  }
  await expect(page.getByLabel(hi('counter.statusPending'))).toHaveCount(2);

  await page.getByRole('link', { name: hi('settings.link') }).click();
  await choose(page, 'English');
  await choose(page, 'हिंदी');
  expect(api.state.passes.size).toBe(0);

  await context.setOffline(false);
  await expect.poll(() => reached, { timeout: 45_000 }).toBeGreaterThan(0);
  // The upload is in progress: switch twice more under it.
  await choose(page, 'English');
  await choose(page, 'हिंदी');
  expect(api.state.passes.size).toBe(0);
  holding = false;
  release();

  await page.getByRole('link', { name: hi('entry.back') }).click();
  await expect(page.getByRole('button', { name: hi('sync.allSynced') })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByLabel(hi('counter.statusSynced'))).toHaveCount(2);

  expect(reached).toBe(1);
  expect(api.state.passes.size).toBe(2);
  const ids = api.pushedPassCreateIds();
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  expect([...api.state.passes.values()].map((p) => p.vehicleTypeNameSnapshot).sort()).toEqual(['Goods vehicle', 'Tempo']);
  expect(JSON.stringify(api.state.pushes.map((p) => [p.vehicles, p.passes]))).not.toMatch(DEVANAGARI);

  // What the device itself stored is in English too.
  const stored = await page.evaluate(
    () =>
      new Promise<string[]>((done, fail) => {
        const open = indexedDB.open('busstand');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('passes').objectStore('passes').getAll();
          all.onsuccess = () => {
            open.result.close();
            done((all.result as { vehicleTypeNameSnapshot: string }[]).map((p) => p.vehicleTypeNameSnapshot).sort());
          };
        };
      }),
  );
  expect(stored).toEqual(['Goods vehicle', 'Tempo']);
});

test('a fresh start offline shows Hindi in the Hindi font', async ({ page, context }) => {
  await createMockApi().install(context);
  await page.goto('/login');
  await choose(page, 'हिंदी');
  await waitForServiceWorkerControl(page);

  await context.setOffline(true);
  page = await reopen(context, page);
  await expect(page.getByRole('button', { name: hi('login.signIn') })).toBeVisible();

  await page.evaluate(() => document.fonts.ready);
  const font = await page.evaluate(() => ({
    check: document.fonts.check('16px "Noto Sans Devanagari Variable"', 'साइन इन करें'),
    // check() is also true when no such family is declared at all, so look for the loaded face too.
    loaded: [...document.fonts].some((f) => f.family.includes('Noto Sans Devanagari') && f.status === 'loaded'),
  }));
  expect(font).toEqual({ check: true, loaded: true });
});
