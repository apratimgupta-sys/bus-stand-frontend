import { expect, test } from '@playwright/test';
import { createMockApi, waitForServiceWorkerControl } from './mockApi';

// The default build under /bus-mis/ (served on 4175, see playwright.config.ts), as on RSCCL.
test.use({ baseURL: 'http://localhost:4175' });

test('under /bus-mis/: sign-in, routes, manifest and service worker stay in /bus-mis/, and work offline', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);

  await page.goto('/bus-mis/');
  await page.getByLabel('Username').fill('counter');
  await page.getByLabel('Password').fill('pw-test');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: /Rakesh Kumar/ }).click();
  await expect(page).toHaveURL('http://localhost:4175/bus-mis/pass');
  await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();

  // In-app links keep the base.
  await expect(page.getByRole('link', { name: 'New pass' })).toHaveAttribute('href', '/bus-mis/pass/new');

  // The manifest and the service worker are scoped to /bus-mis/.
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/bus-mis/manifest.webmanifest');
  const manifest = await (await page.request.get('/bus-mis/manifest.webmanifest')).json();
  expect([manifest.id, manifest.start_url, manifest.scope]).toEqual(['/bus-mis/', '/bus-mis/', '/bus-mis/']);
  await waitForServiceWorkerControl(page);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)).toBe('http://localhost:4175/bus-mis/');

  // Offline: a direct link to a route opens from the cached app shell...
  await context.setOffline(true);
  await page.goto('/bus-mis/pass/new');
  await expect(page.getByRole('heading', { name: 'New pass' })).toBeVisible();

  // ...but the API path never gets the app shell: the navigation goes to the network and fails.
  await expect(page.goto('/bus-mis/api/health')).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
  await context.setOffline(false);
});

test('a direct link into the app under /bus-mis/ opens that screen', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  await page.goto('/bus-mis/pass');
  // Not signed in: the app sends the visitor to its sign-in, still under /bus-mis/.
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(new URL(page.url()).pathname.startsWith('/bus-mis/')).toBe(true);
});
