import { expect, test } from '@playwright/test';
import { addEntry, createMockApi, startDuty, waitForServiceWorkerControl } from './mockApi';

test('entries made offline survive a reload and upload exactly once when back online', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);

  await startDuty(page);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible();
  await waitForServiceWorkerControl(page);

  await context.setOffline(true);
  await addEntry(page, 'JH01AB1234', '10', '3000');
  await addEntry(page, 'JH02CD5678', '20', '4500');
  await addEntry(page, 'JH01AB1234', '5', '1500.50');
  await expect(page.getByRole('button', { name: /Offline · 3 waiting|3 waiting/ })).toBeVisible();

  // Reload while still offline: the app opens from the service worker's cache, the entries are still there.
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
  await expect(page.getByLabel('Waiting to upload')).toHaveCount(3);
  await expect(page.getByRole('button', { name: /3 waiting/ })).toBeVisible();
  expect(api.state.entries.size).toBe(0);

  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByLabel('Uploaded')).toHaveCount(3);

  expect(api.state.entries.size).toBe(3);
  const ids = api.pushedCreateIds();
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(3);
  expect([...api.state.entries.values()].map((e) => e.amountPaise).sort((a, b) => a - b)).toEqual([150050, 300000, 450000]);
});

test('two tabs of the same browser upload each entry once', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);

  await startDuty(page);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible();

  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByRole('heading', { name: /^Today,/ })).toBeVisible();

  await Promise.all([addEntry(page, 'JH01AB1234', '12', '3600'), addEntry(second, 'JH02CD5678', '8', '2400')]);

  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });
  await expect(second.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });

  const ids = api.pushedCreateIds();
  expect(api.state.entries.size).toBe(2);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
});
