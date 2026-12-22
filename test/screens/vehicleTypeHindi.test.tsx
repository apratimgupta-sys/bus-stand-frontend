import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { t } from 'i18next';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRupeesShort } from '@/core/money';
import { setLanguage } from '@/i18n/language';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { IDS, newAdminServer, PASS, renderAdmin, setViewport, TODAY, useAdminClock } from '../helpers/adminEnv';
import { renderApp } from '../helpers/counterEnv';
import { BASE, type FakeAdminServer } from '../helpers/fakeAdminServer';
import { VT } from '../helpers/feeFixtures';
import { passEnv } from '../helpers/passEnv';
import { openTestDb } from '../helpers/testDb';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

let server: FakeAdminServer;
beforeEach(async () => {
  useAdminClock();
  setViewport(390);
  server = newAdminServer();
  msw.use(...server.handlers);
  vi.spyOn(syncScheduler, 'nudge').mockImplementation(() => {});
  await setLanguage('hi');
});
afterEach(() => {
  msw.resetHandlers();
  resetSyncForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const click = (el: HTMLElement) => fireEvent.click(el);

describe('counter screens in Hindi', () => {
  it('shows Hindi type names on the tiles and toast, and saves and queues the English name', async () => {
    const db = openTestDb();
    await passEnv(db);
    await db.vehicleTypes.put({ id: 'vt-er', name: 'E-rickshaw', sortOrder: 7, isActive: true });
    renderApp('/pass/new', { db });
    click(await screen.findByRole('radio', { name: 'माल वाहन' }));
    expect(screen.getByRole('radio', { name: 'E-rickshaw' })).toBeInTheDocument();
    await within(await screen.findByTestId('pass-fee')).findByText('₹ 50.00');
    click(screen.getByRole('button', { name: t('pass.save') }));
    expect(await screen.findByText(t('pass.savedPass', { type: 'माल वाहन', fee: formatRupeesShort(5000) }))).toBeInTheDocument();
    expect((await db.passes.toArray()).map((p) => p.vehicleTypeNameSnapshot)).toEqual(['Goods vehicle']);
    const queued = (await db.outbox.toArray()).filter((r) => r.kind === 'passCreate');
    expect(queued).toHaveLength(1);
    expect(JSON.parse(queued[0]!.payloadJson)).toMatchObject({ vehicleTypeId: VT.goods });
    expect(JSON.stringify(queued)).not.toContain('माल');
  });

  it('shows Hindi type names in the suggestions and the relist dialog', async () => {
    const db = openTestDb();
    await passEnv(db);
    renderApp('/pass/new', { db });
    click(await screen.findByRole('radio', { name: 'कार' }));
    await screen.findByTestId('pass-fee');
    fireEvent.change(screen.getByLabelText(t('pass.regLabelOptional')), { target: { value: 'JH03TT' } });
    const row = (await screen.findByText('JH03TT3333')).closest('button')!;
    expect(within(row).getByText('टेम्पो')).toBeInTheDocument();
    click(row);
    const save = screen.getByRole('button', { name: t('pass.save') });
    await waitFor(() => expect(save).toBeEnabled());
    click(save);
    const dialog = await screen.findByRole('dialog', { name: t('pass.relistTitle', { listed: 'टेम्पो' }) });
    expect(within(dialog).getByText(t('pass.relistBody', { reg: 'JH03TT3333', listed: 'टेम्पो', chosen: 'कार' }))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('pass.relistKeepFee', { listed: 'टेम्पो', fee: formatRupeesShort(2000) }) })).toHaveTextContent('टेम्पो');
    expect(within(dialog).getByRole('button', { name: t('pass.relistChangeFee', { chosen: 'कार', fee: formatRupeesShort(5000) }) })).toHaveTextContent('कार');
  });

  it('shows Hindi type names in the day list, the totals and the pass itself', async () => {
    const db = openTestDb();
    const env = await passEnv(db);
    const { pass } = await env.passes.createWithVehicle({ regNo: 'JH01CC1111', vehicleTypeId: VT.car, officerId: env.officer.id });
    const { router } = renderApp('/pass', { db });
    expect(within(await screen.findByTestId(`pass-row-${pass.id}`)).getByText('कार')).toBeInTheDocument();
    expect(within(screen.getByTestId(`pass-type-${VT.car}`)).getByText('कार')).toBeInTheDocument();
    await router.navigate(`/pass/${pass.id}`);
    expect(within(await screen.findByTestId('pass-detail-type')).getByText('कार')).toBeInTheDocument();
    click(screen.getByRole('button', { name: t('pass.void') }));
    expect(await screen.findByText(t('pass.voidBody', { reg: 'JH01CC1111', type: 'कार', fee: '₹ 50.00' }))).toBeInTheDocument();
  });

  it('uses the type as the heading of a pass without a number', async () => {
    const db = openTestDb();
    const env = await passEnv(db);
    const pass = await env.passes.createWithoutVehicle({ vehicleTypeId: VT.tempo, officerId: env.officer.id });
    renderApp(`/pass/${pass.id}`, { db });
    await screen.findByTestId('pass-detail-type');
    expect(screen.getAllByText('टेम्पो')).toHaveLength(2);
    click(screen.getByRole('button', { name: t('pass.void') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t('pass.voidBodyNoReg', { type: 'टेम्पो', fee: '₹ 20.00' }))).toBeInTheDocument();
  });
});

describe('admin screens in Hindi', () => {
  it('shows Hindi type names in the pass list and the correction form', async () => {
    renderAdmin(`/admin/pass/${PASS.p1}?date=${TODAY}`);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('radio', { name: 'माल वाहन' })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: 'कार' })).toBeChecked();
    expect(screen.getByTestId(`admin-pass-${PASS.p1}`)).toHaveTextContent('कार');
  });

  it('shows the type in Hindi and a full-sentence action label in the wide table', async () => {
    setViewport(1280);
    renderAdmin(`/admin/passes?date=${TODAY}`);
    const row = await screen.findByTestId(`admin-pass-${PASS.p2}`);
    expect(within(row).getByText('बस (दूसरे राज्य)')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'JH02BB2222 ठीक करें' })).toBeInTheDocument();
  });

  it('translates the old and new type in the history, and leaves other values as stored', async () => {
    server.state.audit.push({ id: 1, entity: 'Pass', entityId: PASS.p1, action: 'AdminUpdate', oldValues: { vehicleTypeNameSnapshot: 'Tempo', regNoSnapshot: 'Car' }, newValues: { vehicleTypeNameSnapshot: 'Car', regNoSnapshot: 'Tempo' }, reason: null, actorRole: 'Admin', officerName: null, deviceId: null, at: '2026-12-03T06:00:00Z' });
    renderAdmin(`/admin/pass/${PASS.p1}?date=${TODAY}`);
    const item = await screen.findByTestId('history-item-1');
    const field = t('admin.history.field_vehicleTypeNameSnapshot');
    expect(within(item).getByText(t('admin.history.change', { field, from: 'टेम्पो', to: 'कार' }))).toBeInTheDocument();
    expect(within(item).getByText(t('admin.history.change', { field: t('admin.history.field_vehicleReg'), from: 'Car', to: 'Tempo' }))).toBeInTheDocument();
  });

  it('shows Hindi type names for vehicles and in their editor, and saves the type by id', async () => {
    renderAdmin('/admin/manage/vehicles');
    click(await screen.findByRole('button', { name: 'JH01CC1111 ठीक करें' }));
    expect(screen.getByText('JH01CC1111').closest('.ds-row')).toHaveTextContent('कार');
    const dialog = await screen.findByRole('dialog');
    click(within(dialog).getByRole('radio', { name: 'टेम्पो' }));
    click(within(dialog).getByRole('button', { name: t('admin.manage.saveChanges') }));
    await waitFor(() => expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh1}`)[0]?.body).toEqual({ vehicleTypeId: VT.tempo }));
  });

  it('shows Hindi type names in the fee list, its history and the change form', async () => {
    server.state.fees.push({ id: 'fee-a', vehicleTypeId: VT.car, feePaise: 6000, effectiveFrom: '2026-12-10', changedByRole: 'Admin', officerName: null, reason: null, createdAt: '2026-12-02T10:00:00.000Z' });
    renderAdmin('/settings');
    const car = await screen.findByTestId(`fee-type-${VT.car}`);
    expect(within(car).getByText('कार')).toBeInTheDocument();
    expect(within(car).getByRole('button', { name: 'कार को बंद करें' })).toBeInTheDocument();
    expect(screen.getByTestId('fee-history-fee-a')).toHaveTextContent(t('settings.historyRow', { type: 'कार', date: '10 दिसंबर' }));
    click(screen.getByRole('button', { name: t('settings.changeFee') }));
    expect(await screen.findByRole('radio', { name: 'माल वाहन' })).toBeInTheDocument();
  });

  it('has full-sentence labels for buses and names', async () => {
    const { router } = renderAdmin('/admin/manage/buses');
    expect(await screen.findByRole('button', { name: 'JH01AB1234 ठीक करें' })).toBeInTheDocument();
    await router.navigate('/admin/manage/officers');
    expect(await screen.findByRole('button', { name: 'Rakesh Kumar का नाम बदलें' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rakesh Kumar का नाम बंद करें' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sunita Devi का नाम फिर चालू करें' })).toBeInTheDocument();
  });

  it('has a full-sentence label in the daily record table', async () => {
    setViewport(1280);
    renderAdmin(`/admin?date=${TODAY}`);
    const row = await screen.findByTestId(`admin-row-${IDS.e1}`);
    expect(within(row).getByRole('link', { name: 'JH01AB1234 ठीक करें' })).toBeInTheDocument();
  });

  it('shows Hindi type names on the dashboard chart, issues and filter, and filters by id', async () => {
    const zero = { collectionPaise: 0, passes: 0, depositedPaise: 0, expectedPaise: 0, differencePaise: 0, shiftsNotDeposited: 0, voids: 0, feeDiffers: 0, ticketsPaise: 0 };
    const calls: URLSearchParams[] = [];
    msw.use(
      http.get(`${BASE}/api/admin/dashboard`, ({ request }) => {
        calls.push(new URL(request.url).searchParams);
        return HttpResponse.json({
          from: '2026-11-27',
          to: TODAY,
          bucket: 'day',
          previous: { from: '2026-11-20', to: '2026-11-26' },
          ticketsIncluded: false,
          kpis: { ...zero, collectionPaise: 5000, passes: 1, voids: 1 },
          previousKpis: zero,
          series: [{ start: TODAY, collectionPaise: 5000, passes: 1 }],
          byType: [{ vehicleTypeId: VT.car, name: 'Car', passes: 1, collectionPaise: 5000 }],
          byHour: [{ hour: 9, passes: 1, collectionPaise: 5000 }],
          byOfficer: [],
          deposits: [],
          issues: [{ passId: PASS.p2, date: TODAY, time: '10:05', regNo: 'JH02BB2222', type: 'Bus (interstate)', kind: 'void', feePaise: 5000, officer: 'Sunita Devi' }],
        });
      }),
    );
    renderAdmin('/admin/dashboard');
    const issue = await screen.findByTestId(`issue-${PASS.p2}`);
    expect(within(issue).getByTitle('बस (दूसरे राज्य)')).toHaveTextContent('बस (दूसरे राज्य)');
    expect(screen.getByRole('group', { name: /कार ₹50/ })).toBeInTheDocument();
    click(screen.getByRole('button', { name: t('admin.dashboard.filters.type') }));
    const dialog = await screen.findByRole('dialog');
    click(await within(dialog).findByRole('checkbox', { name: 'माल वाहन' }));
    click(within(dialog).getByRole('button', { name: t('admin.dashboard.filters.apply') }));
    await waitFor(() => expect(calls.at(-1)?.getAll('vehicleTypeId')).toEqual([VT.goods]));
  });
});
