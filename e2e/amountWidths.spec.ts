import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { amountFaults } from './amounts';
import { translator, type Language } from './i18n';
import { TYPE_IDS, createMockApi } from './mockApi';

// The build with Ticket Entries on (served on 4173), so the ticket screens' figures are checked too.

/** 10:00 IST on 8 Dec 2026: the morning shift. */
const START = Date.parse('2026-12-08T04:30:00Z');
const DAY = '2026-12-08';
const WIDTHS = [360, 390];

/** ₹ 12,000.00, ₹ 3,85,200.00 and ₹ 99,99,999.00. */
for (const paise of [12_000_00, 3_85_200_00, 99_99_999_00]) {
  for (const language of ['en', 'hi'] as const) {
    test(`figures of ${paise / 100} rupees stay whole and inside their cards at 360 and 390 px (${language})`, async ({ page, context }) => {
      test.setTimeout(120_000);
      await walk(paise, language, page, context);
    });
  }
}

async function walk(paise: number, language: Language, page: Page, context: BrowserContext) {
  const t = translator(language);
  const found: string[] = [];
  const see = async (screen: string) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 780 });
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      found.push(...(await amountFaults(page)).map((f) => `${width} ${screen}: ${f}`));
    }
  };
  const button = (key: string) => page.getByRole('button', { name: t(key), exact: true });
  const dialog = page.getByRole('dialog');
  const signIn = async (username: string) => {
    await page.goto('/login');
    await page.getByLabel(t('login.username')).fill(username);
    await page.getByLabel(t('login.password')).fill('pw-test');
    await button('login.signIn').click();
  };

  const t0 = Date.now();
  const api = createMockApi({ now: () => new Date(START + (Date.now() - t0)) });
  await context.clock.install({ time: new Date(START) });
  await context.addInitScript((value) => localStorage.setItem('busstand.language', value), language);
  // Every fee is the large figure, today and from next week.
  for (const row of api.state.feeHistory) row.feePaise = paise;
  api.state.feeHistory.push({ ...api.state.feeHistory[1]!, id: 'bbbbbbbb-0000-4000-8000-000000000009', effectiveFrom: '2026-12-15', changedByRole: 'Admin', officerName: 'Rakesh Kumar', createdAt: '2026-12-02T10:00:00.000Z' });
  const listed = api.seedVehicle({ regNo: 'JH05ZZ0001', vehicleTypeId: TYPE_IDS.goods });
  const entry = api.seedEntry({ amountPaise: paise });
  const pass = api.seedPass({ vehicleTypeId: TYPE_IDS.interstate });
  api.seedPass({ vehicleTypeId: TYPE_IDS.car, isVoided: true, voidReason: 'Entered twice' });
  await api.install(context);

  await signIn('counter');
  await page.getByRole('button', { name: /Rakesh Kumar/ }).click();
  await expect(page.getByTestId(`entry-row-${entry.id}`)).toBeVisible();
  await see('today-entries');
  await page.getByText(t('counter.tabByBus'), { exact: true }).click();
  await expect(page.getByTestId('bybus-summary-interstate')).toBeVisible();
  await see('by-bus');
  await page.goto(`/entry/${entry.id}`);
  await expect(page.getByTestId('detail-amount')).toBeVisible();
  await see('entry-detail');
  await page.goto('/pass');
  await expect(page.getByTestId(`pass-row-${pass.id}`)).toBeVisible();
  await see('today-passes');
  await page.goto(`/pass/${pass.id}`);
  await expect(page.getByTestId('pass-detail-fee')).toBeVisible();
  await see('pass-detail');
  await button('pass.void').click();
  await expect(dialog).toBeVisible();
  await see('void-dialog');

  await page.goto('/pass/new');
  await page.getByRole('radio', { name: t('types.busInterstate'), exact: true }).check();
  await page.getByLabel(t('pass.regLabelOptional')).fill(listed.regNo);
  await expect(page.getByTestId('pass-fee')).toBeVisible();
  await see('new-pass');
  await button('pass.save').click();
  await expect(dialog).toBeVisible();
  await see('relist-dialog');
  await dialog.locator('button.ds-btn--secondary').click();
  await expect(page.locator('.app-toast')).toBeVisible();
  await see('saved-message');
  await expect.poll(() => api.state.passes.size).toBe(3);

  await page.goto('/settings');
  await expect(button('settings.changeFee')).toBeVisible();
  await see('settings');
  // Who changed a fee, and when, has the whole line of its history row.
  const who = page.locator('.ds-fees__who').first();
  expect((await who.boundingBox())!.width).toBeGreaterThan((await who.locator('..').boundingBox())!.width - 40);
  await button('settings.changeFee').click();
  await dialog.getByRole('radio', { name: t('types.busInterstate'), exact: true }).check();
  await dialog.getByLabel(t('settings.feeLabel')).fill(String(paise / 100));
  await see('change-fee-dialog');
  // Fee and date each have the dialog's width, so the date box shows its year.
  const feeBox = (await dialog.getByLabel(t('settings.feeLabel')).boundingBox())!;
  const dateBox = (await dialog.getByLabel(t('settings.fromLabel')).boundingBox())!;
  expect(dateBox.width).toBe(feeBox.width);
  expect(dateBox.y).toBeGreaterThan(feeBox.y + feeBox.height);
  // What will be saved is read under the fee, not under the date.
  const preview = (await dialog.getByTestId('fee-preview').boundingBox())!;
  expect(preview.y).toBeGreaterThanOrEqual(feeBox.y + feeBox.height);
  expect(preview.y).toBeLessThan(dateBox.y);

  // The admin's figures are those of the seeded records, with a deposit that leaves the shift short.
  for (const id of [...api.state.passes.keys()].slice(2)) api.state.passes.delete(id);
  api.state.deposits.push({ id: 'dep-1', date: DAY, shift: 'morning', amountPaise: paise, expectedAtRecordingPaise: paise, note: null, recordedAt: `${DAY}T04:00:00.000Z`, updatedAt: `${DAY}T04:00:00.000Z` });
  await page.goto('/pass');
  await button('duty.signOut').click();
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: t('duty.signOut'), exact: true }).click();
  await expect(button('login.signIn')).toBeVisible();

  await signIn('admin');
  await expect(page.locator('.ds-stat--tile').first()).toBeVisible();
  await expect(page.getByTestId(/^deposit-/).first()).toBeVisible();
  await see('admin-dashboard');
  const toggles = page.getByRole('button', { name: t('chart.showTable'), exact: true });
  for (let left = await toggles.count(); left > 0; left--) await toggles.first().click();
  await see('admin-dashboard-tables');
  await page.goto(`/admin?date=${DAY}`);
  await expect(page.getByTestId(`admin-row-${entry.id}`)).toBeVisible();
  await expect(page.getByTestId('shift-morning')).toBeVisible();
  await see('admin-daily-entries');
  await page.goto(`/admin/passes?date=${DAY}`);
  await expect(page.getByTestId(`admin-pass-${pass.id}`)).toBeVisible();
  await expect(page.getByTestId('shift-morning')).toBeVisible();
  await see('admin-daily-passes');
  await page.getByTestId('shift-morning').getByRole('button', { name: t('admin.shift.correct'), exact: true }).click();
  await expect(dialog).toBeVisible();
  await see('admin-correct-deposit');
  await page.goto(`/admin/pass/${pass.id}?date=${DAY}`);
  await expect(dialog).toBeVisible();
  await see('admin-correct-pass');

  expect(found).toEqual([]);
}
