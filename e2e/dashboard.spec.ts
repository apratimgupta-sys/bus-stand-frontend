import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createMockApi, istDate, signIn, TYPE_IDS, type MockApi } from './mockApi';

// The default build (Ticket Entries off), as the bus stand runs it: served on 4174, see playwright.config.ts.
test.use({ baseURL: 'http://localhost:4174' });

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** An instant on an IST day at hh:mm. */
const ist = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+05:30`);

const TODAY = istDate();
const SECOND_OFFICER = '55555555-5555-4555-8555-555555555555';

/** Passes over the last two weeks: two officers, four types, a void, a fee that differs, and one deposit. */
function seed(api: MockApi) {
  api.state.officers.set(SECOND_OFFICER, { id: SECOND_OFFICER, name: 'Meena Devi', isActive: true });
  const second = { officerId: SECOND_OFFICER, officerNameSnapshot: 'Meena Devi' };
  api.seedPass({ at: ist(TODAY, '09:10'), vehicleTypeId: TYPE_IDS.tempo });
  api.seedPass({ at: ist(TODAY, '14:20'), vehicleTypeId: TYPE_IDS.car, ...second });
  api.seedPass({ at: ist(TODAY, '10:05'), vehicleTypeId: TYPE_IDS.goods, isVoided: true, voidReason: 'Entered twice' });
  api.seedPass({ at: ist(addDays(TODAY, -1), '18:30'), vehicleTypeId: TYPE_IDS.car, feePaise: 4500 });
  api.seedPass({ at: ist(addDays(TODAY, -1), '07:45'), vehicleTypeId: TYPE_IDS.intrastate, ...second });
  api.seedPass({ at: ist(addDays(TODAY, -3), '08:15'), vehicleTypeId: TYPE_IDS.intrastate });
  api.seedPass({ at: ist(addDays(TODAY, -6), '16:00'), vehicleTypeId: TYPE_IDS.car });
  api.seedPass({ at: ist(addDays(TODAY, -8), '11:00'), vehicleTypeId: TYPE_IDS.car, ...second });
  api.seedPass({ at: ist(addDays(TODAY, -9), '15:30'), vehicleTypeId: TYPE_IDS.tempo });
  api.seedPass({ at: ist(addDays(TODAY, -12), '12:10'), vehicleTypeId: TYPE_IDS.goods });
  api.state.deposits.push({
    id: '66666666-6666-4666-8666-666666666666',
    date: addDays(TODAY, -1),
    shift: 'evening',
    amountPaise: 4000,
    expectedAtRecordingPaise: 4500,
    note: null,
    recordedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

/** What the Collection and Passes tiles must show for a range: the live passes the mock holds, summed here independently. */
function expectedTotals(api: MockApi, from: string, to: string, typeId?: string) {
  const live = [...api.state.passes.values()].filter((p) => !p.isVoided && p.businessDate >= from && p.businessDate <= to && (!typeId || p.vehicleTypeId === typeId));
  return { paise: live.reduce((n, p) => n + p.feePaise, 0), passes: live.length };
}

const tile = (page: Page, label: string) => page.locator('.ds-stat--tile').filter({ has: page.locator('.ds-stat__label', { hasText: new RegExp(`^${label}$`) }) });
/** The whole-rupee figure on a tile ("₹1,250" -> 1250). */
async function tileRupees(page: Page, label: string): Promise<number> {
  const text = (await tile(page, label).locator('.ds-stat__value').textContent()) ?? '';
  return Number(text.replace(/[^0-9]/g, ''));
}
const monthStart = TODAY.slice(0, 8) + '01';

async function openDashboard(page: Page, api: MockApi) {
  seed(api);
  await signIn(page, 'admin');
  await expect(page).toHaveURL(/\/admin\/dashboard/);
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
}

async function pickType(page: Page, name: string) {
  await page.getByRole('button', { name: /^Vehicle type/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Vehicle type' });
  await dialog.getByLabel(name).check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
}

test('the admin signs in on the dashboard and 7 days shows the tiles', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  await openDashboard(page, api);

  await expect(page.getByRole('button', { name: 'Last 7 days' })).toHaveAttribute('aria-pressed', 'true');
  const want = expectedTotals(api, addDays(TODAY, -6), TODAY);
  await expect.poll(() => tileRupees(page, 'Collection')).toBe(want.paise / 100);
  await expect(tile(page, 'Passes').locator('.ds-stat__value')).toHaveText(String(want.passes));
  expect(api.state.dashboardRequests.at(-1)).toContain(`from=${addDays(TODAY, -6)}&to=${TODAY}`);

  // The other tiles and cards are there: one deposit, the issues, the charts.
  await expect(tile(page, 'Deposited').locator('.ds-stat__value')).toHaveText('₹40');
  await expect(page.getByRole('heading', { name: 'Collection over time' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cash vs deposits' })).toBeVisible();
  await expect(page.getByTestId(`deposit-${addDays(TODAY, -1)}-evening`)).toBeVisible();
});

test('This month asks the server again for the month', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  await openDashboard(page, api);
  await expect.poll(() => api.state.dashboardRequests.length).toBeGreaterThan(0);
  const before = api.state.dashboardRequests.length;

  await page.getByRole('button', { name: 'This month' }).click();
  await expect(page.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/range=thisMonth/);
  await expect.poll(() => api.state.dashboardRequests.length).toBeGreaterThan(before);
  expect(api.state.dashboardRequests.at(-1)).toContain(`from=${monthStart}&to=${TODAY}`);
  const want = expectedTotals(api, monthStart, TODAY);
  await expect.poll(() => tileRupees(page, 'Collection')).toBe(want.paise / 100);
  await expect(tile(page, 'Passes').locator('.ds-stat__value')).toHaveText(String(want.passes));
});

test('a day bar opens that Daily record, and Back returns with the filters kept', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  await openDashboard(page, api);

  await page.getByRole('button', { name: 'Last 30 days' }).click();
  await pickType(page, 'Car');
  await expect(page.getByRole('button', { name: /^Vehicle type.*1 chosen/ })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`range=30d.*type=${TYPE_IDS.car}`));
  const want = expectedTotals(api, addDays(TODAY, -29), TODAY, TYPE_IDS.car);
  await expect.poll(() => tileRupees(page, 'Collection')).toBe(want.paise / 100);

  // Yesterday's bar (its mark is named by the day of the month).
  const day = addDays(TODAY, -1);
  const card = page.getByRole('region', { name: 'Collection over time' });
  await card.getByRole('button', { name: new RegExp(`^${Number(day.slice(8))} `) }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/passes\\?date=${day}`));
  await expect(page.getByRole('heading', { name: 'Passes' })).toBeVisible();
  for (const p of api.state.passes.values()) if (p.businessDate === day) await expect(page.getByText(p.regNoSnapshot ?? 'No number').first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/admin/dashboard\\?.*range=30d.*type=${TYPE_IDS.car}`));
  await expect(page.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^Vehicle type.*1 chosen/ })).toBeVisible();
  await expect.poll(() => tileRupees(page, 'Collection')).toBe(want.paise / 100);
});

/** Presses Download CSV and returns the saved file's name and text. */
async function downloadCsv(page: Page): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV' }).click()]);
  const path = await download.path();
  return { name: download.suggestedFilename(), text: await readFile(path, 'utf8') };
}

/** Fee (₹) of the Active rows of a CSV, in paise. Quoted fields are not used by these columns before the fee. */
function activeFeePaise(csv: string): { paise: number; voided: number; header: string } {
  const [header, ...rows] = csv.replace(/^\uFEFF/, '').trim().split('\r\n') as [string, ...string[]];
  const cells = rows.map((r) => r.split(','));
  return {
    header,
    paise: cells.filter((c) => c[7] === 'Active').reduce((n, c) => n + Math.round(Number(c[5]) * 100), 0),
    voided: cells.filter((c) => c[7] === 'Voided').length,
  };
}

test('Download CSV saves a file whose fee sum equals the Collection tile', async ({ page, context }) => {
  const api = createMockApi();
  await api.install(context);
  await openDashboard(page, api);
  await expect.poll(() => tileRupees(page, 'Collection')).toBeGreaterThan(0);

  const all = await downloadCsv(page);
  expect(all.name).toBe(`passes_${addDays(TODAY, -6)}_${TODAY}.csv`);
  expect(all.text.startsWith('\uFEFF')).toBe(true);
  const parsed = activeFeePaise(all.text);
  expect(parsed.header).toBe('Date,Time (IST),Shift,Registration,Vehicle type,Fee (₹),Fee differs,Status,Void reason,Officer,Pass ID');
  expect(parsed.voided).toBe(1); // the CSV keeps the void; the tile does not count it
  expect(parsed.paise / 100).toBe(await tileRupees(page, 'Collection'));
  await expect(page.getByRole('status').filter({ hasText: `Saved ${all.name}.` })).toBeVisible();

  // With a filter on, the file follows it and still matches the tile.
  await pickType(page, 'Car');
  await expect(page).toHaveURL(new RegExp(`type=${TYPE_IDS.car}`));
  const want = expectedTotals(api, addDays(TODAY, -6), TODAY, TYPE_IDS.car);
  await expect.poll(() => tileRupees(page, 'Collection')).toBe(want.paise / 100);
  const car = await downloadCsv(page);
  expect(api.state.exportRequests.at(-1)).toContain(`vehicleTypeId=${TYPE_IDS.car}`);
  expect(activeFeePaise(car.text).paise / 100).toBe(await tileRupees(page, 'Collection'));
  expect(car.text).not.toContain('Tempo');
});

test('a 390 px phone has no horizontal scroll, for 7 days and with a filter applied', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const api = createMockApi();
  await api.install(context);
  await openDashboard(page, api);
  await expect.poll(() => tileRupees(page, 'Collection')).toBeGreaterThan(0);
  await expect(page.getByTestId(`deposit-${addDays(TODAY, -1)}-evening`)).toBeVisible();

  const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  const plain = await overflow();
  expect(plain.scroll).toBeLessThanOrEqual(plain.client);

  await pickType(page, 'Car');
  await page.getByRole('button', { name: /^Officer/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Officer' });
  await dialog.getByLabel('Meena Devi').check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Deposits ignore type and officer filters').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Officer.*1 chosen/ })).toBeVisible();
  await expect.poll(() => tileRupees(page, 'Collection')).toBeGreaterThan(0);

  const filtered = await overflow();
  expect(filtered.scroll).toBeLessThanOrEqual(filtered.client);
});
