import { expect, test } from '@playwright/test';
import { createMockApi, waitForServiceWorkerControl } from './mockApi';

test('Chrome reports no installability errors for the built app', async ({ page, context }) => {
  await createMockApi().install(context);
  await page.goto('/login');
  await waitForServiceWorkerControl(page);
  await page.reload();

  const manifest = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href ?? '';
    const res = await fetch(href);
    return { type: res.headers.get('content-type'), body: await res.json() };
  });
  expect(manifest.body).toMatchObject({ id: '/', orientation: 'any', categories: ['business', 'productivity'] });

  const cdp = await context.newCDPSession(page);
  const { installabilityErrors: all } = (await cdp.send('Page.getInstallabilityErrors')) as { installabilityErrors: { errorId: string }[] };
  // Playwright contexts are incognito-like, so Chrome always adds 'in-incognito'; it is not about the app.
  const installabilityErrors = all.filter((e) => e.errorId !== 'in-incognito');
  console.log('INSTALLABILITY_ERRORS all=' + JSON.stringify(all) + ' relevant=' + JSON.stringify(installabilityErrors));
  expect(installabilityErrors).toEqual([]);
});
