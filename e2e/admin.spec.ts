import { expect, test } from '@playwright/test';
import { createMockApi, signIn } from './mockApi';

test('admin corrects an entry in a dialog with a reason and sees it in the history', async ({ page, context }) => {
  const api = createMockApi();
  const entry = api.seedEntry();
  await api.install(context);

  await signIn(page, 'admin');
  // The admin lands on the dashboard; the Daily record is one link away.
  await page.getByRole('link', { name: 'Daily record' }).click();
  await expect(page.getByRole('heading', { name: 'Daily record' })).toBeVisible();
  await page.getByTestId(`admin-row-${entry.id}`).click();
  // On the phone the correction is a sheet over the day's rows.
  const dialog = page.getByRole('dialog', { name: /^Correct entry · / });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/admin/entry/${entry.id}`));

  await dialog.getByLabel('Tickets').fill('40');
  await dialog.getByLabel('Amount (₹)').fill('12000');
  // Save stays off until a reason is given.
  await expect(dialog.getByRole('button', { name: 'Save change' })).toBeDisabled();
  await dialog.getByLabel('Reason').fill('Counted twice at the gate');
  await dialog.getByRole('button', { name: 'Save change' }).click();

  // The dialog closes on the daily record, which confirms and shows the corrected row.
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Daily record' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Entry corrected.' })).toBeVisible();
  expect(api.state.entries.get(entry.id)).toMatchObject({ tickets: 40, amountPaise: 1200000 });

  await page.getByTestId(`admin-row-${entry.id}`).click();
  const history = page.getByRole('dialog').getByRole('region', { name: 'History' });
  await expect(history.getByText('Corrected by admin')).toBeVisible();
  await expect(history.getByText('Tickets: 45 → 40')).toBeVisible();
  await expect(history.getByText('Reason: Counted twice at the gate')).toBeVisible();
  await expect(history.getByText('Created')).toBeVisible();
});

test('the correction dialog closes with Escape, Cancel and the browser Back button, and a deep link opens it', async ({ page, context }) => {
  const api = createMockApi();
  const entry = api.seedEntry();
  await api.install(context);

  await signIn(page, 'admin');
  // The admin lands on the dashboard; the Daily record is one link away.
  await page.getByRole('link', { name: 'Daily record' }).click();
  await expect(page.getByRole('heading', { name: 'Daily record' })).toBeVisible();
  const dialog = page.getByRole('dialog', { name: /^Correct entry · / });
  const row = page.getByTestId(`admin-row-${entry.id}`);

  await row.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/admin(\?|$)/);

  await row.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  await row.click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Daily record' })).toBeVisible();

  // A deep link opens the day with the dialog open.
  await page.goto(`/admin/entry/${entry.id}`);
  await expect(dialog).toBeVisible();
  await expect(row).toBeAttached();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(api.state.entries.get(entry.id)).toMatchObject({ tickets: 45 });
});

test('the admin changes the admin password, is signed out and signs in with the new one', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  await signIn(page, 'admin');
  await page.goto('/admin/manage/password');
  await page.getByLabel('Current admin password').fill('wrong-one');
  await page.getByLabel('New admin password', { exact: true }).fill('new-admin-1');
  await page.getByLabel('Confirm new admin password').fill('new-admin-1');
  const change = async () => {
    await page.getByRole('button', { name: 'Change admin password' }).click();
    await page.getByRole('button', { name: 'Change and sign out', exact: true }).click();
  };
  await change();
  await expect(page.getByText('The current admin password is not correct.')).toBeVisible();
  await page.getByLabel('Current admin password').fill('pw-test');
  await change();
  await expect(page.getByText('Admin password changed. Sign in with the new password.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Username')).toBeVisible(); // still signed out
  await signIn(page, 'admin');
  await expect(page.getByText('Username or password is incorrect')).toBeVisible();
  await signIn(page, 'admin', 'new-admin-1');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  expect(api.state.logins).toEqual(['admin', 'admin', 'admin']);
});
