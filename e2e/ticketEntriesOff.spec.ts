import { expect, test } from '@playwright/test';
import { createMockApi, startDuty } from './mockApi';

// The default build: Ticket Entries are off (served on 4174, see playwright.config.ts).
test.use({ baseURL: 'http://localhost:4174' });

test('the counter starts on Vehicle Pass, with no module switch, and ticket routes lead back to it', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);

  await startDuty(page);
  await expect(page).toHaveURL(/\/pass$/);
  await expect(page.getByRole('link', { name: 'New pass' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ticket Entries' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'New entry' })).toHaveCount(0);

  await page.goto('/entry/new');
  await expect(page).toHaveURL(/\/pass$/);
  await expect(page.getByRole('link', { name: 'New pass' })).toBeVisible();
});
