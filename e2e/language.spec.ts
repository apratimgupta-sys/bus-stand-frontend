import { expect, test, type Locator, type Page } from '@playwright/test';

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
