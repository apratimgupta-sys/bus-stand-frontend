import { expect, test } from '@playwright/test';

// The default build (served on 4174, see playwright.config.ts).
test.use({ baseURL: 'http://localhost:4174' });

test('the service worker stores one Devanagari font file, so Hindi works offline', async ({ request }) => {
  const sw = await (await request.get('/sw.js')).text();
  const fonts = [...new Set(sw.match(/[\w-]+\.woff2/g))].map((name) => name.replace(/-[\w-]{8}\.woff2$/, '')).sort();

  expect(fonts).toEqual(['inter-latin-ext-wght-normal', 'inter-latin-wght-normal', 'noto-sans-devanagari-devanagari-wght-normal']);
});
