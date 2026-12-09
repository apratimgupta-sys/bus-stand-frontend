import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { pathOf } from '../helpers/counterEnv';
import { newAdminServer, PASS, renderAdmin, setOnline, setViewport, TODAY, useAdminClock } from '../helpers/adminEnv';
import type { FakeAdminServer } from '../helpers/fakeAdminServer';
import { VT } from '../helpers/feeFixtures';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

let server: FakeAdminServer;
beforeEach(() => {
  useAdminClock();
  setViewport(390);
  server = newAdminServer();
  msw.use(...server.handlers);
});
afterEach(() => {
  msw.resetHandlers();
  vi.useRealTimers();
  delete (navigator as { onLine?: boolean }).onLine;
});

const a = en.admin;
const p = a.pass;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const click = (el: HTMLElement) => fireEvent.click(el);
const button = (name: string) => screen.getByRole('button', { name });
const row = (id: string) => screen.findByTestId(`admin-pass-${id}`);
const passUrl = (id = PASS.p2) => `/admin/pass/${id}?date=${TODAY}`;
const putCalls = (id = PASS.p2) => server.callsTo('PUT', `/api/admin/passes/${id}`);
const reasonField = () => screen.getByLabelText(p.reasonLabel) as HTMLTextAreaElement;

async function openEdit(id = PASS.p2) {
  const view = renderAdmin(passUrl(id));
  await screen.findByRole('heading', { name: p.title });
  await screen.findByLabelText(p.reasonLabel).catch(() => undefined);
  return view;
}

describe('admin pass list', () => {
  it('lists the day\'s passes with the Fee differs flag, voided struck through, and totals without voided', async () => {
    renderAdmin(`/admin/passes?date=${TODAY}`);
    await row(PASS.p1);
    expect(server.callsTo('GET', '/api/admin/passes')[0]?.query.get('date')).toBe(TODAY);
    expect(screen.getByRole('heading', { name: a.dailyRecord })).toBeInTheDocument();

    const p1 = within(screen.getByTestId(`admin-pass-${PASS.p1}`));
    expect(p1.getByText('JH01CC1111')).toBeInTheDocument();
    expect(p1.getByText('₹ 50.00')).toBeInTheDocument();
    expect(p1.queryByText(en.pass.feeDiffers)).toBeNull();
    expect(screen.getByTestId(`admin-pass-${PASS.p1}`)).toHaveAttribute('href', passUrl(PASS.p1));

    const p2 = within(screen.getByTestId(`admin-pass-${PASS.p2}`));
    expect(p2.getByText(en.pass.feeDiffers).closest('.ds-flag')).toHaveClass('ds-flag--warn');

    const voided = screen.getByTestId(`admin-pass-${PASS.p3}`);
    expect(voided).toHaveClass('ds-row--void');
    expect(within(voided).getByText(p.chipVoided)).toBeInTheDocument();

    expect(within(screen.getByTestId('pass-total-passes')).getByText('2')).toBeInTheDocument();
    expect(within(screen.getByTestId('pass-total-fees')).getByText('₹ 170.00')).toBeInTheDocument();
  });

  it('shows the shift summary above the passes too, and Vehicle Pass is the current module', async () => {
    renderAdmin(`/admin/passes?date=${TODAY}`);
    await row(PASS.p1);
    await screen.findByTestId('shift-morning');
    const nav = screen.getByRole('navigation', { name: en.pass.moduleLabel });
    expect(within(nav).getByRole('link', { name: en.pass.tabPass })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: en.pass.tabEntries })).toHaveAttribute('href', `/admin?date=${TODAY}`);
  });

  it('the fee-differs filter asks the server for feeDiffers=true and shows only those passes', async () => {
    const { router } = renderAdmin(`/admin/passes?date=${TODAY}`);
    await row(PASS.p1);
    const filter = screen.getByRole('checkbox', { name: p.feeDiffersOnly });
    expect(filter).not.toBeChecked();
    click(filter);
    await waitFor(() => expect(screen.queryByTestId(`admin-pass-${PASS.p1}`)).toBeNull());
    expect(screen.getByTestId(`admin-pass-${PASS.p2}`)).toBeInTheDocument();
    expect(server.callsTo('GET', '/api/admin/passes').at(-1)?.query.get('feeDiffers')).toBe('true');
    expect(router.state.location.search).toContain('feeDiffers=true');
    // the day's totals do not shrink with the filter
    expect(within(screen.getByTestId('pass-total-passes')).getByText('2')).toBeInTheDocument();
    click(screen.getByRole('checkbox', { name: p.feeDiffersOnly }));
    await row(PASS.p1);
  });

  it('opens with the filter on when the link says feeDiffers=true', async () => {
    renderAdmin(`/admin/passes?date=${TODAY}&feeDiffers=true`);
    await row(PASS.p2);
    expect(screen.queryByTestId(`admin-pass-${PASS.p1}`)).toBeNull();
    expect(screen.getByRole('checkbox', { name: p.feeDiffersOnly })).toBeChecked();
  });

  it('says so when a day has no passes', async () => {
    renderAdmin('/admin/passes?date=2026-12-02');
    expect(await screen.findByText(p.emptyDay)).toBeInTheDocument();
  });

  it('from 960px the passes are a table with a Correct link per row', async () => {
    setViewport(1200);
    renderAdmin(`/admin/passes?date=${TODAY}`);
    const r = await row(PASS.p2);
    expect(within(r).getByRole('link', { name: `${p.correct} JH02BB2222` })).toHaveAttribute('href', passUrl(PASS.p2));
    expect(within(r).getByText(en.pass.feeDiffers)).toBeInTheDocument();
    expect(within(screen.getByTestId('pass-day-totals')).getByText('₹ 170.00')).toBeInTheDocument();
  });
});

describe('admin pass correction', () => {
  it('saves a changed fee with the reason and the pass\'s updatedAt; goes back to the list', async () => {
    const { router } = await openEdit();
    expect(screen.getByText(en.pass.feeDiffers)).toBeInTheDocument();
    expect((screen.getByLabelText(p.feeLabel) as HTMLInputElement).value).toBe('120');
    expect((screen.getByLabelText(p.regLabel) as HTMLInputElement).value).toBe('JH02BB2222');
    expect(screen.getByRole('radio', { name: 'Bus (interstate)' })).toBeChecked();
    expect(button(p.save)).toBeDisabled(); // nothing changed, no reason
    type(screen.getByLabelText(p.feeLabel), '150');
    expect(button(p.save)).toBeDisabled(); // no reason
    type(reasonField(), 'Fee list fee applies');
    click(button(p.save));
    await waitFor(() => expect(pathOf(router)).toBe('/admin/passes'));
    expect(router.state.location.search).toBe(`?date=${TODAY}`);
    expect(putCalls()[0]?.body).toEqual({ feePaise: 15000, reason: 'Fee list fee applies', updatedAt: '2026-12-03T09:00:05.654321+00:00' });
  });

  it('sends only what changed: type, then registration', async () => {
    await openEdit();
    click(screen.getByRole('radio', { name: 'Car' }));
    type(screen.getByLabelText(p.regLabel), 'jh 09 zz 0001');
    type(reasonField(), 'Wrong vehicle picked');
    click(button(p.save));
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(putCalls()[0]?.body).toEqual({ vehicleTypeId: VT.car, regNo: 'JH09ZZ0001', reason: 'Wrong vehicle picked', updatedAt: '2026-12-03T09:00:05.654321+00:00' });
  });

  // Saved before the format check: an unpadded number (valid format, not canonical) or an odd one.
  it.each(['JH02BB222', 'JH 02 X'])('an untouched legacy registration %j is neither warned about nor sent', async (legacy) => {
    server.state.passes.find((x) => x.id === PASS.p2)!.regNoSnapshot = legacy;
    await openEdit();
    expect((screen.getByLabelText(p.regLabel) as HTMLInputElement).value).toBe(legacy);
    expect(screen.queryByText(en.pass.errFormat)).toBeNull();
    type(screen.getByLabelText(p.feeLabel), '150');
    type(reasonField(), 'Fee list fee applies');
    expect(screen.queryByText(en.pass.errFormat)).toBeNull();
    click(button(p.save));
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(putCalls()[0]?.body).toEqual({ feePaise: 15000, reason: 'Fee list fee applies', updatedAt: '2026-12-03T09:00:05.654321+00:00' });
  });

  it('warns about an unknown registration format and saves the key after Use anyway; editing resets it', async () => {
    await openEdit();
    type(screen.getByLabelText(p.regLabel), 'a b c');
    expect(screen.getByText(en.pass.errFormat)).toBeInTheDocument();
    type(reasonField(), 'Odd plate');
    expect(button(p.save)).toBeDisabled();
    click(button(en.pass.useAnyway));
    expect(screen.queryByText(en.pass.errFormat)).toBeNull();
    click(button(p.save));
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(putCalls()[0]?.body).toMatchObject({ regNo: 'ABC' });
  });

  it('editing the registration again brings the warning back', async () => {
    await openEdit();
    type(screen.getByLabelText(p.regLabel), 'ABC');
    click(button(en.pass.useAnyway));
    type(screen.getByLabelText(p.regLabel), 'ABCD');
    expect(screen.getByText(en.pass.errFormat)).toBeInTheDocument();
  });

  it('converts rupees exactly and refuses more than two decimals', async () => {
    await openEdit();
    type(screen.getByLabelText(p.feeLabel), '99.999');
    expect(screen.getByText(en.entry.errAmountDecimals)).toBeInTheDocument();
    type(reasonField(), 'x');
    expect(button(p.save)).toBeDisabled();
    type(screen.getByLabelText(p.feeLabel), '99.90');
    click(button(p.save));
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(putCalls()[0]?.body).toMatchObject({ feePaise: 9990 });
  });

  it('voids with a reason and the updatedAt', async () => {
    const { router } = await openEdit();
    expect(button(p.voidPass)).toBeDisabled();
    type(reasonField(), 'Duplicate pass');
    click(button(p.voidPass));
    await waitFor(() => expect(pathOf(router)).toBe('/admin/passes'));
    const call = server.callsTo('POST', `/api/admin/passes/${PASS.p2}/void`)[0];
    expect(call?.body).toEqual({ reason: 'Duplicate pass', updatedAt: '2026-12-03T09:00:05.654321+00:00' });
  });

  it('a pass changed by someone else (409) reloads, says so, and the next save uses the new updatedAt', async () => {
    await openEdit();
    server.state.passes.find((x) => x.id === PASS.p2)!.updatedAt = '2026-12-03T10:00:00.000009+00:00'; // changed meanwhile
    server.state.passes.find((x) => x.id === PASS.p2)!.feePaise = 13000;
    type(screen.getByLabelText(p.feeLabel), '150');
    type(reasonField(), 'Fee list fee applies');
    const loadsBefore = server.callsTo('GET', '/api/admin/passes').length;
    click(button(p.save));
    expect(await screen.findByText(p.conflict)).toBeInTheDocument();
    await waitFor(() => expect(server.callsTo('GET', '/api/admin/passes').length).toBeGreaterThan(loadsBefore));
    await waitFor(() => expect((screen.getByLabelText(p.feeLabel) as HTMLInputElement).value).toBe('130')); // what the server holds now
    expect(reasonField().value).toBe('Fee list fee applies'); // the reason stays
    type(screen.getByLabelText(p.feeLabel), '150');
    click(button(p.save));
    await waitFor(() => expect(putCalls()).toHaveLength(2));
    expect(putCalls()[1]?.body).toMatchObject({ feePaise: 15000, updatedAt: '2026-12-03T10:00:00.000009+00:00' });
  });

  it('a conflict on a pass reloads the shift summary; so does a saved correction', async () => {
    setViewport(1200);
    renderAdmin(passUrl());
    await screen.findByLabelText(p.reasonLabel);
    await screen.findByTestId('shift-evening');
    const shifts = () => server.callsTo('GET', '/api/admin/shifts').length;
    const before = shifts();
    server.state.passes.find((x) => x.id === PASS.p2)!.updatedAt = '2026-12-03T10:00:00.000009+00:00';
    type(screen.getByLabelText(p.feeLabel), '150');
    type(reasonField(), 'Fee list fee applies');
    click(button(p.save));
    await screen.findByText(p.conflict);
    await waitFor(() => expect(shifts()).toBeGreaterThan(before));
    // the figure the admin sees follows the server
    server.state.passes.find((x) => x.id === PASS.p2)!.feePaise = 20000;
    const mid = shifts();
    type(screen.getByLabelText(p.feeLabel), '150');
    click(button(p.save));
    await waitFor(() => expect(shifts()).toBeGreaterThan(mid));
  });

  it('a voided pass is history only', async () => {
    await openEdit(PASS.p3);
    expect(screen.getByText(p.alreadyVoided)).toBeInTheDocument();
    expect(screen.queryByLabelText(p.reasonLabel)).toBeNull();
  });

  it('an unknown pass says so', async () => {
    renderAdmin(passUrl('0193a000-0000-7000-8000-00000000ffff'));
    expect(await screen.findByText(p.notFound)).toBeInTheDocument();
  });

  it('is online only: offline turns both buttons off', async () => {
    await openEdit();
    type(screen.getByLabelText(p.feeLabel), '150');
    type(reasonField(), 'r');
    act(() => setOnline(false));
    expect(button(p.save)).toBeDisabled();
    expect(button(p.voidPass)).toBeDisabled();
    expect(putCalls()).toHaveLength(0);
  });

  it('shows the pass history newest first with the fee and type changes', async () => {
    server.state.audit.push(
      { id: 1, entity: 'Pass', entityId: PASS.p2, action: 'Create', oldValues: {}, newValues: { regNoSnapshot: 'JH02BB2222', vehicleTypeNameSnapshot: 'Bus (interstate)', feePaise: 15000 }, reason: null, actorRole: 'Officer', officerName: 'Rakesh Kumar', deviceId: 'd', at: '2026-12-03T09:00:05.000Z' },
      { id: 2, entity: 'Pass', entityId: PASS.p2, action: 'AdminUpdate', oldValues: { feePaise: 15000 }, newValues: { feePaise: 12000 }, reason: 'Concession', actorRole: 'Admin', officerName: null, deviceId: null, at: '2026-12-03T09:10:00.000Z' },
    );
    await openEdit();
    const items = await screen.findAllByTestId(/^history-item-/);
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(['history-item-2', 'history-item-1']);
    expect(within(items[0]!).getByText('Fee: ₹ 150.00 → ₹ 120.00')).toBeInTheDocument();
    expect(within(items[0]!).getByText('Reason: Concession')).toBeInTheDocument();
    expect(within(items[1]!).getByText('Fee: ₹ 150.00')).toBeInTheDocument();
    expect(server.callsTo('GET', `/api/admin/passes/${PASS.p2}/audit`)).toHaveLength(1);
  });

  it('from 960px the correction sits beside the day\'s table', async () => {
    setViewport(1200);
    renderAdmin(passUrl());
    expect(await screen.findByLabelText(p.reasonLabel)).toBeInTheDocument();
    expect(screen.getByTestId(`admin-pass-${PASS.p2}`)).toHaveAttribute('aria-current', 'true');
  });
});

describe('manage: vehicles', () => {
  const m = a.manage;
  async function openTab() {
    const view = renderAdmin('/admin/manage/vehicles');
    await screen.findByText('JH01CC1111');
    return view;
  }

  it('is a tab next to Buses and lists every vehicle, including inactive ones and ones with no recent pass', async () => {
    await openTab();
    expect(screen.getByRole('tab', { name: m.tabVehicles })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('JH02BB2222')).toBeInTheDocument();
    expect(screen.getByText('JH03TT3333')).toBeInTheDocument();
    expect(screen.getByText('JH04GG4444')).toBeInTheDocument();
    expect(screen.getByText(`Goods vehicle · ${m.deactivated}`)).toBeInTheDocument();
    expect(server.callsTo('GET', '/api/admin/vehicles')[0]?.query.has('q')).toBe(false);
    expect(server.callsTo('GET', '/api/admin/passes')).toHaveLength(0);
  });

  it('searches by registration, ignoring case and spaces', async () => {
    await openTab();
    type(screen.getByLabelText(m.vehicleSearch), 'jh 04 gg');
    await waitFor(() => {
      expect(screen.queryByText('JH01CC1111')).toBeNull();
      expect(screen.getByText('JH04GG4444')).toBeInTheDocument();
    });
    expect(server.callsTo('GET', '/api/admin/vehicles').at(-1)?.query.get('q')).toBe('jh 04 gg');
    type(screen.getByLabelText(m.vehicleSearch), 'zzzz');
    expect(await screen.findByText(m.noVehicles)).toBeInTheDocument();
  });

  it('the editor starts on the vehicle\'s real type, not a pass snapshot', async () => {
    server.state.vehicles.find((v) => v.id === PASS.veh1)!.vehicleTypeId = VT.goods; // its passes still say Car
    await openTab();
    click(button(`${m.edit} JH01CC1111`));
    expect(screen.getByRole('radio', { name: 'Goods vehicle' })).toBeChecked();
  });

  it('can edit a deactivated vehicle', async () => {
    await openTab();
    click(button(`${m.edit} JH04GG4444`));
    type(screen.getByLabelText(m.regLabel), 'JH04GG0000');
    click(button(m.saveChanges));
    await waitFor(() => expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.vehOld}`)).toHaveLength(1));
  });

  it('changes a vehicle\'s type and registration', async () => {
    await openTab();
    click(button(`${m.edit} JH01CC1111`));
    click(screen.getByRole('radio', { name: 'Goods vehicle' }));
    type(screen.getByLabelText(m.regLabel), 'JH01CC9999');
    click(button(m.saveChanges));
    await waitFor(() => expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh1}`)).toHaveLength(1));
    expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh1}`)[0]?.body).toEqual({ regNo: 'JH01CC9999', vehicleTypeId: VT.goods });
    expect(await screen.findByText('JH01CC9999')).toBeInTheDocument();
    expect(screen.queryByLabelText(m.regLabel)).toBeNull();
  });

  it('sends only the registration when only that changed', async () => {
    await openTab();
    click(button(`${m.edit} JH03TT3333`));
    type(screen.getByLabelText(m.regLabel), 'JH03TT0000');
    click(button(m.saveChanges));
    await waitFor(() => expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh3}`)).toHaveLength(1));
    expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh3}`)[0]?.body).toEqual({ regNo: 'JH03TT0000' });
  });

  it('warns about an unknown format; Use anyway then saves the key; a valid number saves canonical', async () => {
    await openTab();
    click(button(`${m.edit} JH01CC1111`));
    type(screen.getByLabelText(m.regLabel), 'a b c');
    expect(screen.getByText(en.pass.errFormat)).toBeInTheDocument();
    expect(button(m.saveChanges)).toBeDisabled();
    click(button(en.pass.useAnyway));
    expect(button(m.saveChanges)).toBeEnabled();
    click(button(m.saveChanges));
    await waitFor(() => expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh1}`)).toHaveLength(1));
    expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh1}`)[0]?.body).toEqual({ regNo: 'ABC' });
  });

  it.each(['JH03TT333', 'JH 03 X'])('an untouched legacy registration %j is neither warned about nor sent', async (legacy) => {
    server.state.vehicles.find((v) => v.id === PASS.veh3)!.regNo = legacy;
    renderAdmin('/admin/manage/vehicles');
    click(await screen.findByRole('button', { name: `${m.edit} ${legacy}` }));
    expect(screen.getByLabelText(m.regLabel)).toHaveValue(legacy);
    click(screen.getByRole('radio', { name: 'Goods vehicle' }));
    expect(screen.queryByText(en.pass.errFormat)).toBeNull();
    click(button(m.saveChanges));
    await waitFor(() => expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh3}`)).toHaveLength(1));
    expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh3}`)[0]?.body).toEqual({ vehicleTypeId: VT.goods });
  });

  it('sends the canonical registration for a valid number', async () => {
    await openTab();
    click(button(`${m.edit} JH03TT3333`));
    type(screen.getByLabelText(m.regLabel), 'jh 03 tt 7');
    click(button(m.saveChanges));
    await waitFor(() => expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh3}`)).toHaveLength(1));
    expect(server.callsTo('PUT', `/api/admin/vehicles/${PASS.veh3}`)[0]?.body).toEqual({ regNo: 'JH03TT0007' });
  });

  it('a registration another vehicle uses (409) is explained', async () => {
    await openTab();
    click(button(`${m.edit} JH01CC1111`));
    type(screen.getByLabelText(m.regLabel), 'jh02 bb 2222');
    click(button(m.saveChanges));
    expect(await screen.findByText(m.vehicleConflict)).toBeInTheDocument();
    expect(screen.getByLabelText(m.regLabel)).toBeInTheDocument(); // still editing
  });

  it('is online only', async () => {
    await openTab();
    click(button(`${m.edit} JH01CC1111`));
    type(screen.getByLabelText(m.regLabel), 'JH01CC9999');
    act(() => setOnline(false));
    expect(button(m.saveChanges)).toBeDisabled();
  });
});
