import { expect, test } from '@playwright/test';
import { createMockApi, signIn } from './mockApi';

test('admin corrects an entry with a reason and sees it in the history', async ({ page, context }) => {
  const api = createMockApi();
  const entry = api.seedEntry();
  await api.install(context);

  await signIn(page, 'admin');
  await expect(page.getByRole('heading', { name: 'Daily record' })).toBeVisible();
  await page.getByTestId(`admin-row-${entry.id}`).click();
  await expect(page.getByRole('heading', { name: 'Correct entry' })).toBeVisible();

  await page.getByLabel('Tickets').fill('40');
  await page.getByLabel('Amount (₹)').fill('12000');
  // Save stays off until a reason is given.
  await expect(page.getByRole('button', { name: 'Save change' })).toBeDisabled();
  await page.getByLabel('Reason').fill('Counted twice at the gate');
  await page.getByRole('button', { name: 'Save change' }).click();

  // Back on the daily record with the corrected row.
  await expect(page.getByRole('heading', { name: 'Daily record' })).toBeVisible();
  expect(api.state.entries.get(entry.id)).toMatchObject({ tickets: 40, amountPaise: 1200000 });

  await page.getByTestId(`admin-row-${entry.id}`).click();
  const history = page.getByRole('region', { name: 'History' });
  await expect(history.getByText('Corrected by admin')).toBeVisible();
  await expect(history.getByText('Tickets: 45 → 40')).toBeVisible();
  await expect(history.getByText('Reason: Counted twice at the gate')).toBeVisible();
  await expect(history.getByText('Created')).toBeVisible();
});
