import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { amountFaults } from './amounts';
import { translator, type Language } from './i18n';
import { API, TYPE_IDS, createMockApi, istDate, waitForServiceWorkerControl } from './mockApi';

// The default build, as the bus stand runs it (served on 4174, see playwright.config.ts).
test.use({ baseURL: 'http://localhost:4174' });

/** HINDI_SHOTS=<folder> also saves a picture of every screen at 360 px, in both languages (banners: the screen only). */
const SHOTS = process.env.HINDI_SHOTS;
const WIDTHS = [360, 390];
const E_RICKSHAW = 'cccccccc-0000-4000-8000-000000000001';

/** What scrolls sideways, what is cut and what sticks out of the screen. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) out.push(`page scrolls sideways: ${root.scrollWidth} > ${root.clientWidth}`);
    const controls = 'button, [role=tab], [role=button], a.ds-btn, .ds-chip, .app-voidchip, .ds-flag, .ds-badge, .ds-range__chip, [role=dialog]';
    // The only places meant to scroll sideways. (A dialog body computes to overflow-x: auto too, and is not one.)
    const scrolls = (el: Element | null) => !!el?.closest('.ds-range__chips, .ds-table-wrap');
    const nameOf = (el: Element) => `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
    for (const el of document.querySelectorAll<HTMLElement>(controls)) {
      if (!el.checkVisibility() || el.clientWidth <= 1) continue;
      const name = nameOf(el);
      if (el.scrollWidth > el.clientWidth) out.push(`cut: ${name} ${el.scrollWidth} > ${el.clientWidth}`);
      const box = el.getBoundingClientRect();
      if ((box.right > root.clientWidth + 0.5 || box.left < -0.5) && !scrolls(el.parentElement)) out.push(`outside the screen: ${name} ${box.left}..${box.right}`);
    }
    // Dialog bodies and cards that would have to scroll sideways, or that hide what sticks out.
    const boxes = '.ds-dialog, .ds-dialog__body, .ds-card, .ds-list, .ds-fees, .ds-banner, .ds-shifts__item';
    for (const el of document.querySelectorAll<HTMLElement>(boxes)) {
      if (el.checkVisibility() && el.scrollWidth > el.clientWidth) out.push(`overflows sideways: ${nameOf(el)} ${el.scrollWidth} > ${el.clientWidth}`);
    }
    // Words and chips that leave the card, row list or dialog they are in.
    const leaves = (el: Element, rects: Iterable<DOMRect>, what: string) => {
      const card = el.parentElement?.closest(boxes);
      if (!card || scrolls(el)) return;
      const box = card.getBoundingClientRect();
      for (const r of rects) {
        if (r.width > 0 && (r.right > box.right + 0.5 || r.left < box.left - 0.5)) {
          out.push(`leaves its card: ${what} ${Math.round(r.left)}..${Math.round(r.right)} in ${Math.round(box.left)}..${Math.round(box.right)}`);
          return;
        }
      }
    };
    for (const el of document.querySelectorAll('.ds-chip, .app-voidchip, .ds-flag, .ds-badge')) {
      if (el.checkVisibility()) leaves(el, el.getClientRects(), nameOf(el));
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (!node.textContent!.trim() || !parent.checkVisibility({ visibilityProperty: true }) || parent.closest('.app-sr-only, svg, option')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      leaves(parent, range.getClientRects(), nameOf(parent));
    }
    return out;
  });

for (const language of ['en', 'hi'] as const) {
  test(`every screen and dialog fits 360 and 390 px (${language})`, async ({ page, context }) => {
    test.setTimeout(240_000);
    await walk(language, page, context);
  });
}

test.describe('with Ticket Entries on', () => {
  test.use({ baseURL: 'http://localhost:4173' });

  for (const language of ['en', 'hi'] as const) {
    test(`the five Manage tabs fit 360 and 390 px, stay apart and are 44 px high (${language})`, async ({ page, context }) => {
      const t = translator(language);
      await createMockApi().install(context);
      await context.addInitScript((value) => localStorage.setItem('busstand.language', value), language);
      await page.goto('/login');
      await page.getByLabel(t('login.username')).fill('admin');
      await page.getByLabel(t('login.password')).fill('pw-test');
      await page.getByRole('button', { name: t('login.signIn'), exact: true }).click();
      await expect(page).toHaveURL(/\/admin\/dashboard/);

      const found: string[] = [];
      for (const which of ['buses', 'vehicles', 'officers', 'rejected', 'password']) {
        await page.goto(`/admin/manage/${which}`);
        const tabs = page.getByRole('tab');
        await expect(tabs).toHaveCount(5);
        await page.evaluate(() => document.fonts.ready);
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 780 });
          found.push(...(await faults(page)).map((f) => `${width} ${which}: ${f}`));
          // The words themselves: on one line, with a gap to the next.
          const boxes = await tabs.evaluateAll((all) =>
            all.map((el) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              const word = range.getBoundingClientRect();
              return { left: word.left, right: word.right, lines: range.getClientRects().length, height: el.getBoundingClientRect().height };
            }),
          );
          boxes.forEach((b, i) => {
            const next = boxes[i + 1];
            if (b.height < 44) found.push(`${width} ${which}: tab ${i} is ${b.height} px high`);
            if (b.lines !== 1) found.push(`${width} ${which}: tab ${i} wraps`);
            if (next && next.left - b.right < 8) found.push(`${width} ${which}: tabs ${i} and ${i + 1} are ${next.left - b.right} px apart`);
          });
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/${language}-manage-five-${which}-${width}.png` });
        }
      }
      expect(found).toEqual([]);
    });
  }
});

for (const language of ['en', 'hi'] as const) {
  test(`chart axis labels are whole and never touch at 360, 390 and 1280 px (${language})`, async ({ page, context }) => {
    const t = translator(language);
    const api = createMockApi();
    await api.install(context);
    await context.addInitScript((value) => localStorage.setItem('busstand.language', value), language);
    await page.goto('/login');
    await page.getByLabel(t('login.username')).fill('admin');
    await page.getByLabel(t('login.password')).fill('pw-test');
    await page.getByRole('button', { name: t('login.signIn'), exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/dashboard/);
    const found: string[] = [];
    const units = new Set<string>();
    // A day's collection in rupees: axes in thousands, lakhs and crores, with and without a decimal.
    for (const rupees of [9_000, 74_000, 7_40_000, 72_00_000, 7_40_00_000]) {
      api.state.passes.clear();
      for (let day = 0; day < 7; day++) api.seedPass({ at: new Date(Date.now() - day * 86_400_000), feePaise: Math.round((rupees * 100 * (7 - day)) / 7), vehicleTypeId: TYPE_IDS.car });
      await page.goto('/admin/dashboard');
      await expect(page.locator('.ds-chart__bar').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const width of [360, 390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        const seen = await page.evaluate(() => {
          const out: string[] = [];
          const words: string[] = [];
          for (const svg of document.querySelectorAll('.ds-chart svg')) {
            const frame = svg.getBoundingClientRect();
            const labels = [...svg.querySelectorAll('.ds-chart__tick')].map((el) => ({ text: el.textContent ?? '', box: el.getBoundingClientRect() }));
            const plot = svg.querySelector('.ds-chart__axis')!.getBoundingClientRect().left;
            labels.forEach(({ text, box }, i) => {
              words.push(text);
              if (box.left < frame.left - 0.5 || box.right > frame.right + 0.5) out.push(`"${text}" leaves its chart: ${box.left}..${box.right} in ${frame.left}..${frame.right}`);
              if (/^₹/.test(text) && box.right > plot) out.push(`"${text}" runs into the plot`);
              for (const other of labels.slice(i + 1)) {
                // Line boxes of neighbours may meet by a pixel; the letters do not.
                const across = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
                const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
                if (across > 0 && down > 2) out.push(`"${text}" and "${other.text}" overlap`);
              }
            });
          }
          return { out, words };
        });
        found.push(...seen.out.map((f) => `${width} ${rupees}: ${f}`));
        for (const word of seen.words) for (const key of ['thousand', 'lakh', 'crore']) if (word.startsWith('₹') && word.endsWith(t(`chart.${key}`, { n: '' }))) units.add(key);
        if (SHOTS) await page.locator('.ds-chart').first().screenshot({ path: `${SHOTS}/${language}-axis-${rupees}-${width}.png` });
      }
    }
    expect(found).toEqual([]);
    expect([...units].sort()).toEqual(['crore', 'lakh', 'thousand']); // all three were on screen
  });
}

async function walk(language: Language, page: Page, context: import('@playwright/test').BrowserContext) {
  const t = translator(language);
  const found: string[] = [];
  const see = async (screen: string) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 780 });
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      found.push(...[...(await faults(page)), ...(await amountFaults(page))].map((f) => `${width} ${screen}: ${f}`));
      if (SHOTS && width === 360) await page.screenshot({ path: `${SHOTS}/${language}-${screen}.png`, fullPage: !screen.startsWith('banner-'), animations: 'disabled' });
    }
  };
  const button = (key: string, vars?: Record<string, string | number>) => page.getByRole('button', { name: t(key, vars), exact: true });
  const link = (key: string) => page.getByRole('link', { name: t(key), exact: true });
  const dialog = page.getByRole('dialog');
  const offerInstall = () =>
    page.evaluate(() => {
      window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) }));
    });
  const signIn = async (username: string) => {
    await page.getByLabel(t('login.username')).fill(username);
    await page.getByLabel(t('login.password')).fill('pw-test');
    await button('login.signIn').click();
  };

  // The server's clock runs ahead by `skew`, for the wrong-clock banner.
  let skew = 0;
  const api = createMockApi({ now: () => new Date(Date.now() + skew) });
  api.state.officers.set('55555555-5555-4555-8555-555555555555', { id: '55555555-5555-4555-8555-555555555555', name: 'Meena Devi', isActive: true });
  api.state.vehicleTypes.set(E_RICKSHAW, { id: E_RICKSHAW, name: 'E-rickshaw', sortOrder: 6, isActive: true });
  api.state.feeHistory.push({ ...api.state.feeHistory[0]!, id: 'bbbbbbbb-0000-4000-8000-000000000009', vehicleTypeId: E_RICKSHAW, feePaise: 1000 });
  const listed = api.seedVehicle({ regNo: 'JH05ZZ0001', vehicleTypeId: TYPE_IDS.goods });
  const yesterday = api.seedPass({ at: new Date(Date.now() - 86_400_000), vehicleTypeId: TYPE_IDS.interstate });
  await api.install(context);
  // The first counter sign-in gets no fee list, as on a new device that has never had one.
  const fees = api.state.feeHistory.splice(0);
  await context.addInitScript((value) => localStorage.setItem('busstand.language', value), language);

  await page.goto('/login');
  await expect(button('login.signIn')).toBeVisible();
  await see('sign-in');
  await offerInstall();
  await expect(button('install.action')).toBeVisible();
  await see('banner-install-sign-in');

  await signIn('counter');
  await expect(page.getByRole('button', { name: /Rakesh Kumar/ })).toBeVisible();
  await see('duty');
  await page.getByRole('button', { name: /Rakesh Kumar/ }).click();
  await expect(page.getByText(t('pass.syncFees'))).toBeVisible();
  await offerInstall();
  await expect(button('install.action')).toBeVisible();
  await see('banner-no-fee-list-today');
  await button('install.later').click();
  await page.goto('/pass/new');
  await expect(page.getByText(t('pass.syncFees'))).toBeVisible();
  await see('banner-no-fee-list-new-pass');

  api.state.feeHistory.push(...fees);
  await page.goto('/pass');
  await expect(link('pass.newPass')).toBeVisible();
  await expect(page.getByText(t('pass.emptyToday'))).toBeVisible();
  await see('today-empty');

  await link('pass.newPass').click();
  await expect(page.getByRole('radio', { name: t('types.tempo'), exact: true })).toBeVisible();
  await see('new-pass');
  // A listed goods vehicle entered as an interstate bus: the longest names on the two answers.
  await page.getByRole('radio', { name: t('types.busInterstate'), exact: true }).check();
  await page.getByLabel(t('pass.regLabelOptional')).fill(listed.regNo);
  await see('new-pass-filled');
  await button('pass.save').click();
  await expect(dialog).toBeVisible();
  await see('relist-dialog');
  await dialog.locator('button.ds-btn--secondary').click();
  await expect(page.getByRole('status').filter({ hasText: t('types.goodsVehicle') })).toBeVisible();
  await see('new-pass-saved');
  await page.getByRole('radio', { name: t('types.busIntrastate'), exact: true }).check();
  await button('pass.save').click();
  await expect(page.getByRole('status').filter({ hasText: t('types.busIntrastate') })).toBeVisible();
  await button('pass.cancel').click();
  await expect(button('sync.allSynced')).toBeVisible({ timeout: 45_000 });
  await see('today-passes');

  await context.setOffline(true);
  await link('pass.newPass').click();
  await page.getByRole('radio', { name: 'E-rickshaw', exact: true }).check();
  await button('pass.save').click();
  await button('pass.cancel').click();
  await expect(page.getByRole('button', { name: t('sync.offline', { n: 1 }) })).toBeVisible();
  await see('today-offline');

  await page.getByTestId(/^pass-row-/).first().click();
  await expect(button('pass.void')).toBeVisible();
  await see('pass-detail');
  await button('pass.void').click();
  await expect(dialog).toBeVisible();
  await see('void-dialog');
  await button('detail.cancel').click();
  await link('entry.back').click();
  await button('duty.signOut').click();
  await expect(dialog).toBeVisible();
  await see('sign-out-dialog');
  await button('duty.signOutCancel').click();
  await link('settings.link').click();
  await expect(page.getByText(t('settings.needsInternet'))).toBeVisible();
  await see('settings-offline');
  await link('entry.back').click();
  await context.setOffline(false);
  await expect(button('sync.allSynced')).toBeVisible({ timeout: 45_000 });

  // Day closed: yesterday's pass.
  await page.goto(`/pass/${yesterday.id}`);
  await expect(page.getByText(t('detail.closed'))).toBeVisible();
  await see('banner-day-closed');

  // Needs admin: by the time the void arrives, the server has closed that pass's day.
  await page.goto('/pass');
  await expect(button('sync.allSynced')).toBeVisible();
  const row = page.getByTestId(/^pass-row-/).first();
  const refused = api.state.passes.get((await row.getAttribute('data-testid'))!.replace('pass-row-', ''))!;
  await row.click();
  refused.businessDate = istDate(new Date(Date.now() - 86_400_000));
  await button('pass.void').click();
  await dialog.getByLabel(t('detail.reasonLabel')).fill('Entered twice');
  await dialog.getByRole('button', { name: t('pass.void'), exact: true }).click();
  await expect(link('pass.newPass')).toBeVisible();
  await expect.poll(() => api.state.pushes.some((p) => p.passes?.some((x) => x.op === 'void'))).toBe(true);
  await expect(button('sync.allSynced')).toBeVisible();
  await page.goto(`/pass/${refused.id}`);
  await expect(page.getByText(t('pass.needsAdmin'))).toBeVisible();
  await see('banner-needs-admin');

  // Wrong clock: the server says it is 20 minutes later than the device thinks.
  skew = 20 * 60_000;
  await page.goto('/pass');
  await expect(page.getByText(t('counter.phoneDateWrong'))).toBeVisible();
  await see('banner-clock-wrong');
  skew = 0;

  await link('settings.link').click();
  await expect(button('settings.changeFee')).toBeVisible();
  await see('settings');
  await button('settings.changeFee').click();
  await dialog.getByRole('radio', { name: t('types.busInterstate'), exact: true }).check();
  await dialog.getByLabel(t('settings.feeLabel')).fill('125000');
  await see('change-fee-dialog');
  await dialog.getByRole('button', { name: t('settings.cancel'), exact: true }).click();
  await button('settings.addType').click();
  await dialog.getByLabel(t('settings.nameLabel')).fill('E-cart');
  await dialog.getByLabel(t('settings.firstFeeLabel')).fill('15');
  await see('add-type-dialog');
  await dialog.getByRole('button', { name: t('settings.cancel'), exact: true }).click();
  await link('entry.back').click();
  await button('duty.signOut').click();
  await expect(button('login.signIn')).toBeVisible();

  // ---- Admin ----
  const correctable = api.seedPass({ vehicleTypeId: TYPE_IDS.car, feePaise: 4500 });
  api.seedPass({ vehicleTypeId: TYPE_IDS.tempo, isVoided: true, voidReason: 'Entered twice' });
  api.seedPass({ vehicleTypeId: TYPE_IDS.interstate, at: new Date(Date.now() - 3 * 86_400_000) });
  // Uploads the server refused, one per reason the screen words.
  await context.route(`${API}/api/admin/rejected-items*`, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fallback()
      : route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*' },
          contentType: 'application/json',
          body: JSON.stringify(
            ['VALIDATION', 'NOT_FOUND', 'DAY_LOCKED', 'OTHER'].map((code, i) => ({
              id: i + 1,
              itemId: `item-${i}`,
              kind: 'pass',
              op: i % 2 ? 'void' : 'create',
              code,
              deviceId: 'device-abcd1234',
              payload: { feePaise: 15000, deviceCreatedAt: new Date().toISOString(), voidReason: 'Entered twice' },
              at: new Date().toISOString(),
            })),
          ),
        }),
  );

  await signIn('admin');
  const tiles = page.locator('.ds-stat--tile');
  await expect(tiles.first()).toBeVisible();
  await expect(page.getByTestId(/^deposit-/).first()).toBeVisible();
  await see('admin-dashboard');
  for (const which of ['type', 'shift', 'officer']) {
    await page.locator('.ds-filters__btn', { hasText: t(`admin.dashboard.filters.${which}`) }).click();
    await expect(dialog).toBeVisible();
    if (which !== 'shift') await expect(dialog.getByRole('checkbox').first()).toBeVisible();
    await see(`admin-filter-${which}`);
    if (which === 'type') {
      await dialog.getByRole('checkbox').first().check();
      await dialog.getByRole('button', { name: t('admin.dashboard.filters.apply'), exact: true }).click();
    } else if (which === 'shift') {
      await dialog.getByRole('radio').nth(1).check();
      await dialog.getByRole('button', { name: t('admin.dashboard.filters.apply'), exact: true }).click();
    } else {
      await dialog.getByRole('button', { name: t('admin.dashboard.filters.cancel'), exact: true }).click();
    }
    await expect(dialog).toBeHidden();
  }
  await see('admin-dashboard-filtered');
  await button('admin.dashboard.range.custom').click();
  await expect(page.getByLabel(t('admin.dashboard.range.from'), { exact: true })).toBeVisible();
  await expect(page.getByLabel(t('admin.dashboard.range.to'), { exact: true })).toBeVisible();
  await see('admin-custom-dates');

  await page.goto('/admin/passes');
  await expect(page.getByTestId('shift-morning')).toBeVisible();
  await expect(page.getByTestId(/^admin-pass-/).first()).toBeVisible();
  await see('admin-daily-record');
  const morning = page.getByTestId('shift-morning');
  await morning.getByRole('button', { name: t('admin.shift.record'), exact: true }).click();
  await page.getByLabel(t('admin.shift.amountLabel')).fill('125000');
  await see('admin-record-deposit');
  await button('admin.shift.save').click();
  await expect(morning.getByTestId('shift-deposited')).toBeVisible();
  await see('admin-daily-deposited');
  await morning.getByRole('button', { name: t('admin.shift.correct'), exact: true }).click();
  await see('admin-correct-deposit');
  await button('admin.shift.cancel').click();

  // By id: the passes seeded together can tie on time, and a voided one has no correction form.
  await page.getByTestId(`admin-pass-${correctable.id}`).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: t('admin.pass.cancel'), exact: true })).toBeVisible();
  await see('admin-correct-pass');
  await dialog.getByRole('button', { name: t('admin.pass.cancel'), exact: true }).click();

  await page.goto('/admin/manage/vehicles');
  const edit = page.getByRole('button', { name: t('admin.manage.editLabel', { reg: listed.regNo }) });
  await expect(edit).toBeVisible();
  await see('admin-manage-vehicles');
  await edit.click();
  await expect(page.getByRole('dialog', { name: t('admin.manage.editVehicleTitle', { reg: listed.regNo }) })).toBeVisible();
  await see('admin-edit-vehicle');
  await page.keyboard.press('Escape');
  const tab = (key: string) => page.locator('.ds-seg').getByText(t(key), { exact: true });
  await tab('admin.manage.tabNames').click();
  await expect(page.getByText('Meena Devi')).toBeVisible();
  await see('admin-manage-names');
  await page.getByRole('button', { name: t('admin.manage.renameLabel', { name: 'Meena Devi' }) }).click();
  await expect(page.getByRole('dialog', { name: t('admin.manage.renameTitle', { name: 'Meena Devi' }) })).toBeVisible();
  await see('admin-rename');
  await page.goto('/admin/manage/rejected');
  await expect(page.getByTestId('rejected-1')).toBeVisible();
  await see('admin-manage-rejected');
  await tab('admin.manage.tabPassword').click();
  await page.getByLabel(t('admin.password.newLabel'), { exact: true }).fill('new-password-1');
  await page.getByLabel(t('admin.password.confirmLabel'), { exact: true }).fill('new-password-1');
  await see('admin-manage-password');
  await button('admin.password.save').click();
  await expect(dialog).toBeVisible();
  await see('admin-password-confirm');
  await dialog.getByRole('button', { name: t('admin.manage.cancel'), exact: true }).click();
  await button('admin.adminPassword.save').click();
  await expect(page.getByText(t('admin.adminPassword.currentMissing'), { exact: true })).toBeVisible();
  await see('admin-password-error');
  await page.getByLabel(t('admin.adminPassword.currentLabel'), { exact: true }).fill('pw-test');
  await page.getByLabel(t('admin.adminPassword.newLabel'), { exact: true }).fill('new-password-1');
  await page.getByLabel(t('admin.adminPassword.confirmLabel'), { exact: true }).fill('new-password-1');
  await button('admin.adminPassword.save').click();
  await expect(dialog).toBeVisible();
  await see('admin-own-password-confirm');
  await dialog.getByRole('button', { name: t('admin.manage.cancel'), exact: true }).click();
  await page.goto('/settings');
  await expect(button('settings.changeFee')).toBeVisible();
  await see('admin-settings');

  // A new version waiting: the worker file changes on disk during the test, and is always put back.
  const swFile = resolve(import.meta.dirname, '../dist-off/sw.js');
  const original = readFileSync(swFile);
  await page.goto('/admin/dashboard');
  await waitForServiceWorkerControl(page);
  await page.reload();
  await expect(tiles.first()).toBeVisible();
  try {
    writeFileSync(swFile, Buffer.concat([original, Buffer.from(`\n// build B ${Date.now()}\n`)]));
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
    await expect(button('update.action')).toBeVisible({ timeout: 30_000 });
    await see('banner-update');
    // The words and the button share a centre line.
    const middle = async (selector: string) => {
      const box = (await page.locator(selector).boundingBox())!;
      return box.y + box.height / 2;
    };
    const banner = '.ds-banner:has-text("' + t('update.ready') + '")';
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 780 });
      expect(Math.abs((await middle(`${banner} > span`)) - (await middle(`${banner} > button`)))).toBeLessThanOrEqual(1);
    }
  } finally {
    writeFileSync(swFile, original);
  }

  expect(found).toEqual([]);
}
