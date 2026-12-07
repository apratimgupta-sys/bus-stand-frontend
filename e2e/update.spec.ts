import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createMockApi, startDuty, waitForServiceWorkerControl } from './mockApi';

test('a new service worker shows the banner outside the entry form and never reloads until Update is tapped', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);

  // Build A is what `vite preview` serves from dist/. Build B is the same worker with one more comment:
  // Playwright cannot swap the worker script in flight (context.route does not see the browser's own
  // worker-script update fetch), so the file on disk is changed during the test and always put back.
  const swFile = resolve(import.meta.dirname, '../dist/sw.js');
  const original = readFileSync(swFile);
  test.info().annotations.push({ type: 'note', description: 'dist/sw.js is edited during this test and restored after it' });

  await startDuty(page);
  await waitForServiceWorkerControl(page);
  // A normal later visit: the page loads already controlled by the worker. (workbox-window only reloads
  // after an update when a worker controlled the page at registration, so the first-ever load would not.)
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
  await expect(page.getByText('A new version is ready.')).toHaveCount(0);

  await page.getByRole('link', { name: 'New entry' }).click();
  await page.getByLabel('Tickets').fill('37');
  await page.getByLabel('Amount (₹)').fill('1234');
  // A marker on window: it disappears if the page reloads.
  await page.evaluate(() => ((window as unknown as { __noReload: boolean }).__noReload = true));

  try {
    // The browser now finds a byte-different worker at the same URL.
    writeFileSync(swFile, Buffer.concat([original, Buffer.from(`\n// build B ${Date.now()}\n`)]));
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
    });

    // The new worker is installed and waiting; the banner never shows while the entry form is open.
    await page.waitForFunction(
      async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        return reg?.waiting != null;
      },
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(1500);
    await expect(page.getByText('A new version is ready.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Update' })).toHaveCount(0);
    await expect(page.getByLabel('Tickets')).toHaveValue('37');
    await expect(page.getByLabel('Amount (₹)')).toHaveValue('1234');
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);

    // Leaving the form (the typed text is dropped by the person, nothing was saved) brings the banner on Today.
    await page.getByRole('link', { name: 'Back' }).click();
    await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
    await expect(page.getByText('A new version is ready.')).toBeVisible({ timeout: 30_000 });
    // The banner waits: the page did not reload on its own.
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);

    // Only the tap applies the update (skipWaiting, then the page reloads).
    const reloaded = page.waitForEvent('load', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Update' }).click();
    await reloaded;
    await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBeUndefined();
    await expect(page.getByText('A new version is ready.')).toHaveCount(0);
  } finally {
    writeFileSync(swFile, original);
  }
});

test('first session: Update reloads even though no worker controlled the page when it loaded', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  const swFile = resolve(import.meta.dirname, '../dist/sw.js');
  const original = readFileSync(swFile);

  // The first-ever visit: the page loaded with no controlling worker. The marker goes on right after that
  // load (the sign-in is client-side navigation) and must survive until the Update tap, so a reload
  // slipping in before it (e.g. a helper's) would fail the case instead of silently changing the path.
  await startDuty(page);
  await page.evaluate(() => ((window as unknown as { __noReload: boolean }).__noReload = true));
  // clients.claim() gives control without a reload.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
  await page.getByRole('link', { name: 'New entry' }).click();
  await page.getByLabel('Tickets').fill('37');
  await page.getByLabel('Amount (₹)').fill('1234');

  try {
    writeFileSync(swFile, Buffer.concat([original, Buffer.from(`\n// build B ${Date.now()}\n`)]));
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
    });
    // No banner over the open form; it shows once the officer is back on Today.
    await page.waitForTimeout(1500);
    await expect(page.getByText('A new version is ready.')).toHaveCount(0);
    await expect(page.getByLabel('Tickets')).toHaveValue('37');
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
    await page.getByRole('link', { name: 'Back' }).click();
    await expect(page.getByText('A new version is ready.')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);

    const reloaded = page.waitForEvent('load', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Update' }).click();
    await reloaded;
    await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBeUndefined();
  } finally {
    writeFileSync(swFile, original);
  }
});
