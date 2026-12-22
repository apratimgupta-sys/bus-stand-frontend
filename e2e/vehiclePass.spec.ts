import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { TYPE_IDS, createMockApi, signIn, startDuty, waitForServiceWorkerControl, type MockApi } from './mockApi';

/**
 * The shift depends on the IST time of day, so these specs never use the machine's clock. Both the browser
 * (Playwright's clock on the context) and the mock server start at 10:00 IST on 8 Dec 2026 (04:30 UTC, the
 * Morning shift, IST date 2026-12-08) and then run forward at real speed, so timers and sync still work.
 */
const START = Date.parse('2026-12-08T04:30:00Z');
const DAY = '2026-12-08';

async function startAtTenIst(context: BrowserContext): Promise<MockApi> {
  const t0 = Date.now();
  const api = createMockApi({ now: () => new Date(START + (Date.now() - t0)) });
  await context.clock.install({ time: new Date(START) });
  await api.install(context);
  return api;
}

/** Vehicle Pass home of the counter (module switch on Today). */
async function openPasses(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Vehicle Pass' }).click();
  await expect(page.getByRole('link', { name: 'New pass' })).toBeVisible();
}

/**
 * New pass, type first: the type tile, the registration, Save pass (the screen stays, with a toast). A
 * registration not on the list is added with its type when the pass is saved. Cancel returns to the
 * Vehicle Pass home. Returns the fee shown
 * for the pass before saving.
 */
async function addPass(page: Page, reg: string, type: string): Promise<string> {
  await page.getByRole('link', { name: 'New pass' }).click();
  await page.getByRole('radio', { name: type, exact: true }).check();
  const fee = page.getByTestId('pass-fee');
  await expect(fee).toContainText('₹');
  // The app keeps ₹ and its figure together with a no-break space; the specs compare with a plain one.
  const shown = ((await fee.textContent()) ?? '').replace('Fee', '').replace(/\u00a0/g, ' ').trim();
  await page.getByLabel('Vehicle registration number').fill(reg);
  await page.getByRole('button', { name: 'Save pass' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pass saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('link', { name: 'New pass' })).toBeVisible();
  return shown;
}

test('passes made offline survive a reload and reach the server exactly once, even when an answer is lost', async ({ page, context }) => {
  const api = await startAtTenIst(context);
  api.seedVehicle({ regNo: 'JH05ZZ0001', vehicleTypeId: TYPE_IDS.goods });

  await startDuty(page);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible();
  await waitForServiceWorkerControl(page);
  await openPasses(page);

  await context.setOffline(true);
  expect(await addPass(page, 'JH05ZZ0001', 'Goods vehicle')).toBe('₹ 50.00'); // a listed goods vehicle, from the vehicle list the pull brought
  expect(await addPass(page, 'JH10AB4321', 'Tempo')).toBe('₹ 20.00'); // a new vehicle, added offline with the pass
  expect(await addPass(page, 'JH10AB4321', 'Tempo')).toBe('₹ 20.00'); // and listed now: used again, no new vehicle
  await expect(page.getByLabel('Waiting to upload')).toHaveCount(3);
  await expect(page.getByRole('button', { name: /\d+ waiting/ })).toBeVisible();

  // Reload while still offline: the app opens from the service worker's cache, the passes are still there.
  await page.reload();
  await expect(page.getByRole('link', { name: 'New pass' })).toBeVisible();
  await expect(page.getByLabel('Waiting to upload')).toHaveCount(3);
  await expect(page.getByRole('button', { name: /\d+ waiting/ })).toBeVisible();
  expect(api.state.passes.size).toBe(0);

  // Back online. The first upload is applied by the server but its answer is lost: the phone sends it again.
  api.state.loseNextPushAnswer = true;
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByLabel('Uploaded')).toHaveCount(3);

  expect(api.state.passes.size).toBe(3);
  const ids = api.pushedPassCreateIds();
  expect(ids.length).toBeGreaterThan(3); // the resend carried the same three again
  expect(new Set(ids).size).toBe(3);
  const regs = [...api.state.passes.values()].map((p) => p.regNoSnapshot).sort();
  expect(regs).toEqual(['JH05ZZ0001', 'JH10AB4321', 'JH10AB4321']);
  expect([...api.state.passes.values()].map((p) => p.feePaise).sort((a, b) => a - b)).toEqual([2000, 2000, 5000]);
  expect([...api.state.passes.values()].every((p) => p.shift === 'morning' && p.businessDate === DAY)).toBe(true);
  expect(api.state.vehicles.size).toBe(2); // the seeded one and the one added offline, once
});

test('three new vehicles made offline through the new flow each reach the server once', async ({ page, context }) => {
  const api = await startAtTenIst(context);

  await startDuty(page);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible();
  await waitForServiceWorkerControl(page);
  await openPasses(page);

  await context.setOffline(true);
  expect(await addPass(page, 'JH10AB0001', 'Tempo')).toBe('₹ 20.00');
  expect(await addPass(page, 'JH10AB0002', 'Car')).toBe('₹ 50.00');
  expect(await addPass(page, 'JH10AB0003', 'Goods vehicle')).toBe('₹ 50.00');
  await expect(page.getByLabel('Waiting to upload')).toHaveCount(3);

  await page.reload();
  await expect(page.getByRole('link', { name: 'New pass' })).toBeVisible();
  await expect(page.getByLabel('Waiting to upload')).toHaveCount(3);
  expect(api.state.passes.size).toBe(0);
  expect(api.state.vehicles.size).toBe(0);

  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByLabel('Uploaded')).toHaveCount(3);

  expect(api.state.passes.size).toBe(3);
  expect(api.state.vehicles.size).toBe(3);
  expect(new Set(api.pushedPassCreateIds()).size).toBe(3);
  expect([...api.state.passes.values()].map((p) => p.regNoSnapshot).sort()).toEqual(['JH10AB0001', 'JH10AB0002', 'JH10AB0003']);
  expect([...api.state.vehicles.values()].map((v) => v.regNo).sort()).toEqual(['JH10AB0001', 'JH10AB0002', 'JH10AB0003']);
  expect(api.pushedSetTypes()).toHaveLength(0);
});

test('"Change to" on a listed vehicle made offline syncs one setType and the vehicle takes the new type', async ({ page, context }) => {
  const api = await startAtTenIst(context);
  const listed = api.seedVehicle({ regNo: 'JH05ZZ0001', vehicleTypeId: TYPE_IDS.goods });

  await startDuty(page);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible();
  await waitForServiceWorkerControl(page);
  await openPasses(page);

  await context.setOffline(true);
  await page.getByRole('link', { name: 'New pass' }).click();
  await page.getByRole('radio', { name: 'Car', exact: true }).check();
  await page.getByLabel('Vehicle registration number').fill('JH05ZZ0001');
  await page.getByRole('button', { name: 'Save pass' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Listed as Goods vehicle' })).toBeVisible();
  // Each answer shows what it charges: Car ₹50, Goods vehicle ₹50.
  await expect(dialog.getByRole('button', { name: 'Keep Goods vehicle · ₹50', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Change to Car · ₹50', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pass saved' })).toHaveText('Pass saved: Car · ₹50×');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('link', { name: 'New pass' })).toBeVisible();
  await expect(page.getByLabel('Waiting to upload')).toHaveCount(1);
  expect(api.state.vehicles.get(listed.id)?.vehicleTypeId).toBe(TYPE_IDS.goods);

  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByLabel('Uploaded')).toHaveCount(1);

  expect(api.pushedSetTypes()).toHaveLength(1);
  expect(api.state.setTypeOps).toHaveLength(1);
  expect(api.state.vehicles.size).toBe(1);
  expect(api.state.vehicles.get(listed.id)?.vehicleTypeId).toBe(TYPE_IDS.car);
  expect([...api.state.passes.values()].map((p) => [p.regNoSnapshot, p.vehicleTypeId])).toEqual([['JH05ZZ0001', TYPE_IDS.car]]);
});

test('a fee change in Settings applies to the next pass, not to the ones already made', async ({ page, context }) => {
  const api = await startAtTenIst(context);

  await startDuty(page);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible();
  await openPasses(page);

  expect(await addPass(page, 'JH11CC0001', 'Car')).toBe('₹ 50.00');
  await expect(page.getByTestId(/^pass-row-/)).toHaveCount(1);
  await expect(page.getByTestId(/^pass-row-/).first()).toContainText('₹ 50.00');

  // Settings (online): the Car fee becomes ₹70 from today.
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Fees' })).toBeVisible();
  await expect(page.getByTestId(`fee-type-${TYPE_IDS.car}`)).toContainText('₹ 50.00');
  await page.getByRole('button', { name: 'Change fee' }).click();
  await page.getByRole('radio', { name: 'Car', exact: true }).check();
  await page.getByLabel('New fee').fill('70');
  await expect(page.getByLabel('From date')).toHaveValue(DAY);
  await page.getByLabel('Reason (optional)').fill('New rate');
  await page.getByRole('button', { name: 'Save fee' }).click();
  await expect(page.getByTestId(`fee-type-${TYPE_IDS.car}`)).toContainText('₹ 70.00');
  expect(api.state.feeHistory.filter((r) => r.vehicleTypeId === TYPE_IDS.car)).toHaveLength(2);
  expect(api.state.feeHistory.at(-1)).toMatchObject({ feePaise: 7000, effectiveFrom: DAY, changedByRole: 'Officer', officerName: 'Rakesh Kumar', reason: 'New rate' });

  await page.getByRole('link', { name: 'Back' }).click();
  await openPasses(page);
  // The pass made before keeps its fee.
  await expect(page.getByTestId(/^pass-row-/).first()).toContainText('₹ 50.00');

  // The next pass shows and saves the new fee.
  expect(await addPass(page, 'JH11CC0002', 'Car')).toBe('₹ 70.00');
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });

  const passes = [...api.state.passes.values()].sort((a, b) => a.deviceCreatedAt.localeCompare(b.deviceCreatedAt));
  expect(passes.map((p) => [p.regNoSnapshot, p.feePaise])).toEqual([
    ['JH11CC0001', 5000],
    ['JH11CC0002', 7000],
  ]);
  // The server's fee for today is now ₹70, so the earlier ₹50 pass is the one flagged.
  expect(passes.map((p) => p.feeDiffers)).toEqual([true, false]);
  await expect(page.getByTestId(/^pass-row-/)).toHaveCount(2);
  await expect(page.getByText('Fee differs')).toHaveCount(1);
});

test('a pass that arrives after the deposit shows as "changed since deposit" on the shift', async ({ page, context }) => {
  const api = await startAtTenIst(context);
  api.seedEntry(); // ₹13,500 of tickets, made 10:00 IST: Morning
  api.seedPass(); // Car ₹50, Morning
  api.seedPass({ at: new Date('2026-12-08T08:00:00Z') }); // 13:30 IST: Evening, to show the shifts are kept apart

  await signIn(page, 'admin');
  // The admin lands on the dashboard; the Daily record is one link away.
  await page.getByRole('link', { name: 'Daily record' }).click();
  await expect(page.getByRole('heading', { name: 'Daily record' })).toBeVisible();
  const morning = page.getByTestId('shift-morning');
  const evening = page.getByTestId('shift-evening');
  await expect(morning.getByTestId('shift-expected')).toHaveText('₹ 13,550.00');
  await expect(evening.getByTestId('shift-expected')).toHaveText('₹ 50.00');

  // The deposit matches what is expected.
  await morning.getByRole('button', { name: 'Record deposit' }).click();
  await morning.getByLabel('Amount deposited').fill('13550');
  await morning.getByRole('button', { name: 'Save deposit' }).click();
  await expect(morning.getByTestId('shift-deposited')).toContainText('₹ 13,550.00');
  await expect(morning.getByText('Settled')).toBeVisible();
  await expect(morning.getByText(/Changed since deposit/)).toHaveCount(0);
  expect(api.state.deposits).toHaveLength(1);
  expect(api.state.deposits[0]).toMatchObject({ date: DAY, shift: 'morning', amountPaise: 1355000, expectedAtRecordingPaise: 1355000 });

  // A late pass of the Morning shift (a Tempo, 11:00 IST) reaches the server afterwards.
  api.seedPass({ vehicleTypeId: TYPE_IDS.tempo, at: new Date('2026-12-08T05:30:00Z') });

  // Another day and back: the admin's day loads again.
  await page.getByRole('button', { name: 'Previous day' }).click();
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(morning.getByTestId('shift-expected')).toHaveText('₹ 13,570.00');
  await expect(morning.getByText('Changed since deposit: +₹ 20.00')).toBeVisible();
  await expect(morning.getByTestId('shift-difference')).toContainText('Short ₹ 20.00');
  await expect(morning.getByTestId('shift-deposited')).toContainText('₹ 13,550.00');
  // The Evening shift is untouched.
  await expect(evening.getByTestId('shift-expected')).toHaveText('₹ 50.00');
  await expect(evening.getByText('Not deposited yet')).toBeVisible();
});

test('a pass saved without a registration syncs with no vehicle and lists by its type alone', async ({ page, context }) => {
  const api = await startAtTenIst(context);

  await startDuty(page);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible();
  await openPasses(page);

  await page.getByRole('link', { name: 'New pass' }).click();
  await page.getByRole('radio', { name: 'Tempo', exact: true }).check();
  await expect(page.getByTestId('pass-fee')).toContainText('₹');
  await page.getByRole('button', { name: 'Save pass' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pass saved' })).toHaveText('Pass saved: Tempo · ₹20×');
  await page.getByRole('button', { name: 'Cancel' }).click();

  const row = page.getByTestId(/^pass-row-/);
  await expect(row).toHaveCount(1);
  await expect(row.locator('.ds-row__title')).toHaveText('Tempo');
  await expect(row.locator('.ds-row__meta')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'All synced' })).toBeVisible({ timeout: 45_000 });
  const passes = [...api.state.passes.values()];
  expect(passes.map((p) => [p.vehicleId, p.regNoSnapshot, p.vehicleTypeId, p.feePaise])).toEqual([[null, null, TYPE_IDS.tempo, 2000]]);
  expect(api.state.vehicles.size).toBe(0);
});
