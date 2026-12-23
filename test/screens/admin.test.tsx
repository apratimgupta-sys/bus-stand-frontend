import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { setLanguage } from '@/i18n/language';
import { pathOf } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
import { IDS, newAdminServer, renderAdmin, setOnline, setViewport, TODAY, useAdminClock } from '../helpers/adminEnv';
import type { FakeAdminServer } from '../helpers/fakeAdminServer';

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
  delete (navigator as { onLine?: boolean }).onLine; // back to the browser's own value
});

const a = en.admin;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const click = (el: HTMLElement) => fireEvent.click(el);
const button = (name: string) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const row = (id: string) => screen.findByTestId(`admin-row-${id}`);
const dayLoaded = () => row(IDS.e1);
const calls = (method: string, path: string) => server.callsTo(method, path);
const reasonField = () => screen.getByLabelText(a.entry.reasonLabel) as HTMLTextAreaElement;

const entryUrl = (id = IDS.e1) => `/admin/entry/${id}?date=${TODAY}`;
const entryDialog = (reg = 'JH01AB1234') => screen.findByRole('dialog', { name: `${a.entry.title} · ${reg}` });
const noDialog = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
async function openEdit(id = IDS.e1, reg = 'JH01AB1234') {
  const view = renderAdmin(entryUrl(id));
  await entryDialog(reg);
  await screen.findByLabelText(a.entry.reasonLabel).catch(() => undefined); // a voided entry has no form
  return view;
}
const tabLoaded = (name: string) => screen.findByRole('tab', { name });

describe('admin daily record', () => {
  it('day_screen_shows_server_rows_and_totals; voided rows are struck through and left out of the totals', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    expect(calls('GET', '/api/admin/entries')[0]?.query.get('date')).toBe(TODAY);
    expect(screen.getByRole('heading', { name: a.dailyRecord })).toBeInTheDocument();
    expect(screen.getByText(a.label)).toBeInTheDocument();
    expect(screen.getByText('Thu, 3 Dec 2026')).toBeInTheDocument();

    expect(within(screen.getByTestId('total-entries')).getByText('2')).toBeInTheDocument();
    expect(within(screen.getByTestId('total-tickets')).getByText('52')).toBeInTheDocument();
    expect(within(screen.getByTestId('total-collected')).getByText('₹ 13,600.00')).toBeInTheDocument();

    const row1 = within(screen.getByTestId(`admin-row-${IDS.e1}`));
    expect(row1.getByText('14:05')).toBeInTheDocument();
    expect(row1.getByText('JH01AB1234')).toBeInTheDocument();
    expect(row1.getByText('Rakesh Kumar · 42 tickets')).toBeInTheDocument();
    expect(row1.getByText('₹ 12,600.00')).toBeInTheDocument();
    expect(screen.getByTestId(`admin-row-${IDS.e1}`)).toHaveAttribute('href', `/admin/entry/${IDS.e1}?date=${TODAY}`);

    const voided = screen.getByTestId(`admin-row-${IDS.e2}`);
    expect(voided).toHaveClass('ds-row--void'); // struck through by the design system
    expect(within(voided).getByText(a.chipVoided)).toBeInTheDocument();
    expect(screen.getByTestId(`admin-row-${IDS.e1}`)).not.toHaveClass('ds-row--void');
    expect(within(screen.getByTestId(`admin-row-${IDS.e3}`)).getByText(a.chipClock)).toBeInTheDocument();
  });

  it('shows EDITED only when updatedAt is more than 2 seconds after serverReceivedAt', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    expect(within(screen.getByTestId(`admin-row-${IDS.e1}`)).getByText(a.chipEdited)).toBeInTheDocument(); // +10 min
    expect(within(screen.getByTestId(`admin-row-${IDS.e2}`)).queryByText(a.chipEdited)).toBeNull(); // untouched
    expect(within(screen.getByTestId(`admin-row-${IDS.e3}`)).queryByText(a.chipEdited)).toBeNull(); // +1 s
    expect(within(screen.getByTestId(`admin-row-${IDS.e1}`)).queryByText(a.chipClock)).toBeNull();
  });

  it('previous and next day change ?date=; next is disabled at today', async () => {
    const { router } = renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    expect(button(a.nextDay)).toBeDisabled();
    click(button(a.prevDay));
    await screen.findByText('Wed, 2 Dec 2026');
    expect(router.state.location.search).toBe('?date=2026-12-02');
    await screen.findByText(a.emptyDay);
    expect(calls('GET', '/api/admin/entries').map((c) => c.query.get('date'))).toContain('2026-12-02');
    expect(button(a.nextDay)).toBeEnabled();
    click(button(a.nextDay));
    await dayLoaded();
    expect(router.state.location.search).toBe(`?date=${TODAY}`);
    expect(button(a.nextDay)).toBeDisabled();
  });

  it('a future or malformed ?date= shows today', async () => {
    renderAdmin('/admin?date=2026-12-25');
    await dayLoaded();
    expect(screen.getByText('Thu, 3 Dec 2026')).toBeInTheDocument();
    expect(calls('GET', '/api/admin/entries').map((c) => c.query.get('date'))).toEqual([TODAY]);
  });

  it('shows the rejected banner and opens Manage on the Rejected tab', async () => {
    server.state.rejected.push(
      { id: 1, itemId: IDS.e1, kind: 'entry', op: 'update', code: 'DAY_LOCKED', deviceId: 'dev-aaaa-1234', payload: {}, at: '2026-12-03T08:00:00Z' },
      { id: 2, itemId: IDS.busOld, kind: 'bus', op: 'create', code: 'VALIDATION', deviceId: 'dev-aaaa-1234', payload: { regNo: 'JH01' }, at: '2026-12-03T08:01:00Z' },
    );
    const { router } = renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    const banner = await screen.findByText('2 uploads were rejected — review');
    const q = calls('GET', '/api/admin/rejected-items')[0]?.query;
    expect([q?.get('from'), q?.get('to')]).toEqual([TODAY, TODAY]);
    click(banner);
    await screen.findByText(a.rejected.intro);
    expect(pathOf(router)).toBe('/admin/manage/rejected');
  });

  it('has no banner when nothing was rejected', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    expect(screen.queryByText(/rejected — review/)).toBeNull();
  });

  it('offline_shows_needs_internet_message, and Retry loads the day', async () => {
    server.state.offline = true;
    renderAdmin(`/admin?date=${TODAY}`);
    expect(await screen.findByText(a.needsInternet)).toBeInTheDocument();
    expect(screen.queryByTestId(`admin-row-${IDS.e1}`)).toBeNull();
    server.state.offline = false;
    click(button(a.retry));
    await dayLoaded();
    expect(screen.queryByText(a.needsInternet)).toBeNull();
  });

  describe('a sleeping server (timeout while online)', () => {
    it('a load that times out says the server is starting, retries by itself and then shows the day', async () => {
      server.state.sleepFor = 1;
      server.state.sleepOn = 'GET /api/admin/entries';
      renderAdmin(`/admin?date=${TODAY}`, { timeoutMs: 50 });
      expect(await screen.findByText(a.serverStarting, {}, { timeout: 4_000 })).toBeInTheDocument();
      expect(screen.queryByText(a.needsInternet)).toBeNull();
      await screen.findByTestId(`admin-row-${IDS.e1}`, {}, { timeout: 4_000 }); // the second request is answered, no tap on Retry
      expect(screen.queryByText(a.serverStarting)).toBeNull();
      expect(server.state.sleeps).toBe(1);
      expect(calls('GET', '/api/admin/entries')).toHaveLength(1); // the sleeping one is not recorded as answered
    });

    it('gives up after 3 tries in all and leaves Retry', async () => {
      server.state.sleepFor = 3;
      server.state.sleepOn = 'GET /api/admin/entries';
      renderAdmin(`/admin?date=${TODAY}`, { timeoutMs: 30 });
      await waitFor(() => expect(server.state.sleeps).toBe(3), { timeout: 5_000 });
      expect(await screen.findByText(a.serverStarting, {}, { timeout: 4_000 })).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 1_300));
      expect(server.state.sleeps).toBe(3); // no fourth try
      server.state.sleepFor = 0;
      click(button(a.retry));
      await dayLoaded();
    });

    it('a save that times out shows the starting notice (not "needs internet") and Retry sends it again', async () => {
      renderAdmin(entryUrl(), { timeoutMs: 50 });
      await screen.findByLabelText(a.entry.reasonLabel);
      type(screen.getByLabelText(en.entry.ticketsLabel), '41');
      type(reasonField(), 'x');
      server.state.sleepFor = 1;
      server.state.sleepOn = `PUT /api/admin/entries/${IDS.e1}`;
      click(button(a.entry.save));
      expect(await screen.findByText(a.serverStartingSave)).toBeInTheDocument();
      expect(screen.queryByText(a.needsInternet)).toBeNull();
      expect(button(a.entry.save)).toBeEnabled(); // the browser is online: the person may try again
      click(button(a.retry));
      await screen.findByRole('heading', { name: a.dailyRecord });
      expect(calls('PUT', `/api/admin/entries/${IDS.e1}`)[0]?.body).toEqual({ tickets: 41, reason: 'x' });
    });

    it('a timeout while the browser is offline is still "needs internet"', async () => {
      act(() => setOnline(false));
      server.state.sleepFor = 1;
      server.state.sleepOn = 'GET /api/admin/entries';
      renderAdmin(`/admin?date=${TODAY}`, { timeoutMs: 50 });
      expect(await screen.findByText(a.needsInternet)).toBeInTheDocument();
      expect(screen.queryByText(a.serverStarting)).toBeNull();
    });
  });

  it('shows a neutral offline notice while the browser is offline', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    expect(screen.queryByText(a.needsInternet)).toBeNull();
    act(() => setOnline(false));
    expect(screen.getByText(a.needsInternet).closest('.ds-banner')).toHaveClass('ds-banner--neutral');
    act(() => setOnline(true));
    expect(screen.queryByText(a.needsInternet)).toBeNull();
  });

  it('pending counter notice: entries waiting on this device under an admin session', async () => {
    const { db } = renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    expect(screen.queryByText(/waiting to sync/)).toBeNull();
    const item = (n: number) => ({ id: `op-${n}`, kind: 'entryCreate' as const, payloadJson: '{}', createdAt: NOW_ISO, attempts: 0, lastError: null, seq: n });
    await db.outbox.bulkAdd([item(1), item(2), item(3)]);
    const notice = await screen.findByText('3 counter entries on this device are waiting to sync — sign in as the counter to send them');
    expect(notice.closest('.ds-banner')).toHaveClass('ds-banner--warn');
    await db.outbox.bulkDelete(['op-2', 'op-3']);
    expect(await screen.findByText('1 counter entry on this device is waiting to sync — sign in as the counter to send them')).toBeInTheDocument();
  });

  it('signs out through the auth repo and goes to sign-in', async () => {
    const { router, auth } = renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    click(button(en.duty.signOut));
    await waitFor(() => expect(pathOf(router)).toBe('/login'));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it('asks before signing out when counter entries are still on this device', async () => {
    const { db, auth } = renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    await db.outbox.add({ id: 'op-1', kind: 'entryCreate', payloadJson: '{}', createdAt: NOW_ISO, attempts: 0, lastError: null, seq: 1 });
    click(button(en.duty.signOut));
    const dialog = await screen.findByRole('dialog');
    expect(auth.logout).not.toHaveBeenCalled();
    click(within(dialog).getByRole('button', { name: en.duty.signOut }));
    await waitFor(() => expect(auth.logout).toHaveBeenCalledTimes(1));
  });

  it('phone width shows rows, not a table; desktop shows the table with the day totals in its foot', async () => {
    setViewport(390);
    const phone = renderAdmin(`/admin?date=${TODAY}`);
    await dayLoaded();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByTestId(`admin-row-${IDS.e1}`).tagName).toBe('A');
    phone.unmount();

    setViewport(1280);
    renderAdmin(`/admin?date=${TODAY}`);
    const table = await screen.findByRole('table', { name: a.table.caption });
    expect(table.closest('.ds-table-wrap')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      a.table.time,
      en.counter.colBus,
      a.table.type,
      a.table.officer,
      en.counter.colTickets,
      en.counter.colAmount,
      a.table.flags,
      a.table.action,
    ]);
    const voided = screen.getByTestId(`admin-row-${IDS.e2}`);
    expect(voided.tagName).toBe('TR');
    expect(voided).toHaveClass('ds-row--void');
    expect(within(voided).getByText('JH05C7781').closest('td')).toHaveClass('ds-strike');
    expect(within(voided).getByText('₹ 2,700.00')).toHaveClass('ds-strike');
    expect(within(screen.getByTestId(`admin-row-${IDS.e1}`)).getByText('Interstate')).toHaveClass('ds-chip', 'ds-chip--inter');
    const foot = within(screen.getByTestId('day-totals'));
    expect(foot.getByText('52')).toBeInTheDocument(); // the voided 18 tickets are left out
    expect(foot.getByText('₹ 13,600.00')).toBeInTheDocument();
    expect(screen.queryByTestId('total-tickets')).toBeNull();
    expect(screen.getByRole('link', { name: `${a.table.correct} JH01AB1234` })).toHaveAttribute('href', `/admin/entry/${IDS.e1}?date=${TODAY}`);
  });
});

describe('admin correct entry', () => {
  it('edit_and_void_need_a_reason', async () => {
    await openEdit();
    expect(screen.getByText('3 Dec, 14:05 · Rakesh Kumar')).toBeInTheDocument();
    const save = () => button(a.entry.save);
    const voidBtn = () => button(a.entry.voidEntry);
    expect(voidBtn()).toBeDisabled();
    expect(save()).toBeDisabled();

    type(screen.getByLabelText(en.entry.ticketsLabel), '40');
    expect(save()).toBeDisabled(); // changed, still no reason
    type(reasonField(), '   ');
    expect(save()).toBeDisabled();
    expect(voidBtn()).toBeDisabled();

    type(reasonField(), 'Counted again');
    expect(save()).toBeEnabled();
    expect(voidBtn()).toBeEnabled();
    type(reasonField(), 'bad\u0000reason');
    expect(save()).toBeDisabled();
    expect(screen.getByText(a.entry.errReasonChars)).toBeInTheDocument();
    expect(calls('PUT', `/api/admin/entries/${IDS.e1}`)).toHaveLength(0);
  });

  it('a reason alone does not enable Save change: something must change', async () => {
    await openEdit();
    type(reasonField(), 'Looked again');
    expect(button(a.entry.save)).toBeDisabled();
    expect(button(a.entry.voidEntry)).toBeEnabled();
  });

  it('checks tickets and amount as the counter does, and previews the amount in paise-exact rupees', async () => {
    await openEdit();
    type(reasonField(), 'x');
    type(screen.getByLabelText(en.entry.ticketsLabel), '4x');
    expect(screen.getByText(en.entry.errTicketsInvalid)).toBeInTheDocument();
    expect(button(a.entry.save)).toBeDisabled();
    type(screen.getByLabelText(en.entry.ticketsLabel), '40');
    type(screen.getByLabelText(en.entry.amountLabel), '12,000.505');
    expect(screen.getByText(en.entry.errAmountDecimals)).toBeInTheDocument();
    type(screen.getByLabelText(en.entry.amountLabel), '0.10');
    expect(screen.getByTestId('amount-preview')).toHaveTextContent('Will be saved as ₹ 0.10');
  });

  it('double click on Save change sends one PUT with only the changed fields, closes the dialog, confirms and shows the refreshed day', async () => {
    const { router } = renderAdmin(entryUrl());
    await entryDialog();
    await screen.findByLabelText(a.entry.reasonLabel);
    const shiftLoads = () => calls('GET', '/api/admin/shifts').length;
    await waitFor(() => expect(shiftLoads()).toBeGreaterThan(0));
    const shiftsBefore = shiftLoads();
    type(screen.getByLabelText(en.entry.ticketsLabel), '40');
    type(screen.getByLabelText(en.entry.amountLabel), '12,000.50');
    type(reasonField(), '  Counted again ');
    await doubleClick(button(a.entry.save));
    await waitFor(() => expect(pathOf(router)).toBe('/admin'));
    expect(router.state.location.search).toBe(`?date=${TODAY}`);
    await noDialog();
    expect(await screen.findByText(a.saved.entry)).toBeInTheDocument();
    await waitFor(() => expect(shiftLoads()).toBe(shiftsBefore + 1)); // the shift summary is loaded again
    const puts = calls('PUT', `/api/admin/entries/${IDS.e1}`);
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toEqual({ tickets: 40, amountPaise: 1200050, reason: 'Counted again' });
    const r = within(await row(IDS.e1));
    await waitFor(() => expect(r.getByText('Rakesh Kumar · 40 tickets')).toBeInTheDocument());
    expect(r.getByText('₹ 12,000.50')).toBeInTheDocument();
  });

  it('sends a changed bus only', async () => {
    await openEdit();
    expect(screen.getByText('JH01AB1234 · Interstate')).toBeInTheDocument();
    click(screen.getByLabelText(a.entry.busLabel));
    expect(screen.getByLabelText(a.entry.busLabel)).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('JH05C7781 · Intrastate')).toBeInTheDocument();
    expect(screen.queryByText('JH09ZZ0001 · Intrastate')).toBeNull(); // inactive buses are not offered
    click(screen.getByText('JH05C7781 · Intrastate'));
    type(reasonField(), 'Wrong bus');
    click(button(a.entry.save));
    await noDialog();
    expect(calls('PUT', `/api/admin/entries/${IDS.e1}`)[0]?.body).toEqual({ busId: IDS.busIntra, reason: 'Wrong bus' });
  });

  it('void sends one POST with the reason and shows the entry as voided', async () => {
    await openEdit();
    type(reasonField(), 'Entered twice');
    await doubleClick(button(a.entry.voidEntry));
    const r = await row(IDS.e1);
    await waitFor(() => expect(within(r).getByText(a.chipVoided)).toBeInTheDocument());
    expect(r).toHaveClass('ds-row--void');
    const posts = calls('POST', `/api/admin/entries/${IDS.e1}/void`);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ reason: 'Entered twice' });
  });

  it('a 409 shows the conflict text, keeps the reason and loads the entry again', async () => {
    server.state.failNext.set(`PUT /api/admin/entries/${IDS.e1}`, { status: 409, code: 'CONFLICT' });
    await openEdit();
    const loads = () => calls('GET', '/api/admin/entries').length;
    const before = loads();
    type(screen.getByLabelText(en.entry.ticketsLabel), '41');
    type(reasonField(), 'x');
    click(button(a.entry.save));
    expect(await screen.findByText(a.entry.conflict)).toBeInTheDocument();
    await waitFor(() => expect(loads()).toBe(before + 1));
    expect(reasonField().value).toBe('x');

    // Someone else changed it meanwhile: the form shows what the server holds now.
    server.state.entries[0]!.tickets = 45;
    server.state.entries[0]!.updatedAt = '2026-12-03T10:00:00.000Z';
    server.state.failNext.set(`POST /api/admin/entries/${IDS.e1}/void`, { status: 409, code: 'CONFLICT' });
    click(button(a.entry.voidEntry));
    await waitFor(() => expect(loads()).toBe(before + 2));
    await waitFor(() => expect((screen.getByLabelText(en.entry.ticketsLabel) as HTMLInputElement).value).toBe('45'));
    expect(screen.getByText(a.entry.conflict)).toBeInTheDocument();
  });

  it('shows a server rejection inline and stays on the screen', async () => {
    server.state.failNext.set(`PUT /api/admin/entries/${IDS.e1}`, { status: 400, code: 'VALIDATION' });
    await openEdit();
    type(screen.getByLabelText(en.entry.ticketsLabel), '41');
    type(reasonField(), 'x');
    click(button(a.entry.save));
    expect(await screen.findByText(a.entry.rejected)).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByText(a.entry.rejected)).toBeInTheDocument(); // inside the dialog, which stays open

    server.state.failNext.set(`POST /api/admin/entries/${IDS.e1}/void`, { status: 404, code: 'NOT_FOUND' });
    click(button(a.entry.voidEntry));
    expect(await screen.findByText(a.entry.notFound)).toBeInTheDocument();
    server.state.failNext.set(`POST /api/admin/entries/${IDS.e1}/void`, { status: 500, code: 'X' });
    click(button(a.entry.voidEntry));
    expect(await screen.findByText(a.voidFailed)).toBeInTheDocument();
  });

  it('history renders old to new values, newest first, with who and when', async () => {
    server.state.audit.push(
      { id: 1, entity: 'Entry', entityId: IDS.e1, action: 'Create', oldValues: {}, newValues: { regNoSnapshot: 'JH01AB1234', tickets: 42, amountPaise: 1260000 }, reason: null, actorRole: 'Officer', officerName: 'Rakesh Kumar', deviceId: 'd', at: '2026-12-03T08:35:00Z' },
      { id: 2, entity: 'Entry', entityId: IDS.e1, action: 'Update', oldValues: { tickets: 42 }, newValues: { tickets: 45 }, reason: null, actorRole: 'Officer', officerName: 'Rakesh Kumar', deviceId: 'd', at: '2026-12-03T08:40:00Z' },
      { id: 3, entity: 'Entry', entityId: IDS.e1, action: 'AdminUpdate', oldValues: { tickets: 45, amountPaise: 1260000 }, newValues: { tickets: 40, amountPaise: 1200000 }, reason: 'Counted again', actorRole: 'Admin', officerName: null, deviceId: null, at: '2026-12-03T09:00:00Z' },
      { id: 4, entity: 'Entry', entityId: IDS.e1, action: 'AdminVoid', oldValues: { isVoided: false }, newValues: { isVoided: true }, reason: 'Entered twice', actorRole: 'Admin', officerName: null, deviceId: null, at: '2026-12-03T09:10:00Z' },
      { id: 5, entity: 'Entry', entityId: IDS.e2, action: 'Void', oldValues: {}, newValues: {}, reason: 'other entry', actorRole: 'Officer', officerName: 'X', deviceId: 'd', at: '2026-12-03T09:10:00Z' },
    );
    await openEdit();
    const q = calls('GET', '/api/admin/audit')[0]?.query;
    expect([q?.get('entity'), q?.get('entityId')]).toEqual(['Entry', IDS.e1]);
    const items = await screen.findAllByTestId(/^history-item-/);
    expect(items).toHaveLength(4);
    expect(items.map((i) => within(i).getByTestId('history-action').textContent)).toEqual([a.history.AdminVoid, a.history.AdminUpdate, a.history.Update, a.history.Create]);

    const corrected = within(items[1]!);
    expect(corrected.getByText('Tickets: 45 → 40')).toBeInTheDocument();
    expect(corrected.getByText('Amount: ₹ 12,600.00 → ₹ 12,000.00')).toBeInTheDocument();
    expect(corrected.getByText('Reason: Counted again')).toBeInTheDocument();
    expect(corrected.getByText('3 Dec, 14:30 · Admin')).toBeInTheDocument();
    expect(within(items[2]!).getByText('Tickets: 42 → 45')).toBeInTheDocument();
    expect(within(items[2]!).getByText('3 Dec, 14:10 · Rakesh Kumar')).toBeInTheDocument();
    expect(within(items[3]!).getByText('Bus: JH01AB1234')).toBeInTheDocument();
    expect(within(items[3]!).getByText('Amount: ₹ 12,600.00')).toBeInTheDocument();
  });

  it('shows a voided entry as read-only history', async () => {
    await openEdit(IDS.e2, 'JH05C7781');
    expect(screen.getByText(a.entry.alreadyVoided)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: a.entry.save })).toBeNull();
    expect(screen.queryByRole('button', { name: a.entry.voidEntry })).toBeNull();
    expect(await screen.findByText(a.history.empty)).toBeInTheDocument();
  });

  it('says so when the entry is not on that day', async () => {
    const { router } = renderAdmin(`/admin/entry/${IDS.e1}?date=2026-12-02`);
    const dialog = await screen.findByRole('dialog', { name: a.entry.title });
    expect(within(dialog).getByText(a.entry.notFound)).toBeInTheDocument();
    click(within(dialog).getByRole('button', { name: a.back }));
    await noDialog();
    expect(pathOf(router)).toBe('/admin');
  });

  it('save is disabled while the browser is offline, with the neutral notice; nothing is queued', async () => {
    await openEdit();
    type(screen.getByLabelText(en.entry.ticketsLabel), '41');
    type(reasonField(), 'x');
    expect(button(a.entry.save)).toBeEnabled();
    act(() => setOnline(false));
    expect(screen.getByText(a.needsInternet).closest('.ds-banner')).toHaveClass('ds-banner--neutral');
    expect(button(a.entry.save)).toBeDisabled();
    expect(button(a.entry.voidEntry)).toBeDisabled();
    fireEvent.submit(document.getElementById(button(a.entry.save).getAttribute('form')!)!);
    expect(calls('PUT', `/api/admin/entries/${IDS.e1}`)).toHaveLength(0);
    act(() => setOnline(true));
    expect(button(a.entry.save)).toBeEnabled();
  });

  it('a save that cannot reach the server shows the offline notice with Retry and sends nothing else', async () => {
    const { db } = await openEdit();
    type(screen.getByLabelText(en.entry.ticketsLabel), '41');
    type(reasonField(), 'x');
    server.state.offline = true;
    click(button(a.entry.save));
    expect(await screen.findByText(a.needsInternet)).toBeInTheDocument();
    expect(button(a.entry.save)).toBeDisabled();
    expect(button(a.entry.voidEntry)).toBeDisabled();
    expect(await db.outbox.count()).toBe(0); // admin changes are never queued
    server.state.offline = false;
    click(button(a.retry));
    await noDialog();
    expect(calls('PUT', `/api/admin/entries/${IDS.e1}`)[0]?.body).toEqual({ tickets: 41, reason: 'x' });
  });

  describe('as a dialog over the list', () => {
    const rowLink = (id = IDS.e1, reg = 'JH01AB1234') => within(screen.getByTestId(`admin-row-${id}`)).getByRole('link', { name: `${a.table.correct} ${reg}` });

    it('desktop: the correction opens as a centred dialog over the full-width table; saving closes it and refreshes the day', async () => {
      setViewport(1280);
      const { router } = renderAdmin(entryUrl());
      const dialog = await entryDialog();
      expect(dialog).toHaveClass('ds-dialog', 'ds-dialog--form', 'ds-dialog--wide', 'ds-sheet');
      expect(dialog.closest('aside')).toBeNull();
      expect(document.querySelector('.ds-split')).toBeNull(); // no side column
      expect(screen.getByTestId(`admin-row-${IDS.e1}`)).toHaveAttribute('aria-current', 'true');
      expect(screen.getByRole('table', { hidden: true })).not.toHaveClass('ds-table--compact');
      // The dialog has the head (title, Close), the form with History under it in the body, the actions in the footer.
      expect(within(dialog).getByRole('button', { name: en.dialog.close })).toHaveClass('ds-iconbtn');
      const body = dialog.querySelector('.ds-dialog__body')!;
      expect(within(body as HTMLElement).getByLabelText(a.entry.reasonLabel)).toBeInTheDocument();
      expect(within(body as HTMLElement).getByRole('region', { name: a.history.title })).toBeInTheDocument();
      const footer = dialog.querySelector('.ds-dialog__actions') as HTMLElement;
      expect(within(footer).getAllByRole('button').map((b) => b.textContent)).toEqual([a.entry.voidEntry, a.entry.cancel, a.entry.save]);
      expect(within(footer).getByRole('button', { name: a.entry.voidEntry })).toHaveClass('ds-btn--danger');
      expect(within(footer).getByRole('button', { name: a.entry.save })).toHaveClass('ds-btn--primary');
      expect(within(footer).getByRole('button', { name: a.entry.cancel })).toHaveClass('ds-btn--secondary');
      expect(screen.getByLabelText(en.entry.ticketsLabel).closest('.ds-dialog__body')).toBeInTheDocument();

      type(screen.getByLabelText(en.entry.ticketsLabel), '40');
      type(reasonField(), 'Counted again');
      click(button(a.entry.save));
      await waitFor(() => expect(pathOf(router)).toBe('/admin'));
      await noDialog();
      await screen.findByRole('table');
      expect(await screen.findByText(a.saved.entry)).toBeInTheDocument();
      await waitFor(() => expect(screen.getByTestId(`admin-row-${IDS.e1}`)).toHaveTextContent('40'));
    });

    it('opens from the row, keeps the list where it is, and puts focus on the first field', async () => {
      setViewport(1280);
      const { router } = renderAdmin(`/admin?date=${TODAY}`);
      await dayLoaded();
      const loads = calls('GET', '/api/admin/entries').length;
      click(rowLink());
      const dialog = await entryDialog();
      expect(pathOf(router)).toBe(`/admin/entry/${IDS.e1}`);
      expect(screen.getByRole('table', { hidden: true })).toBeInTheDocument();
      expect(calls('GET', '/api/admin/entries')).toHaveLength(loads); // the list behind was not loaded again or replaced
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(within(dialog).getByLabelText(a.entry.busLabel)); // the first field
    });

    it('Escape closes it, returns to the list and puts focus back on the row link', async () => {
      setViewport(1280);
      const { router } = renderAdmin(`/admin?date=${TODAY}`);
      await dayLoaded();
      const link = rowLink();
      link.focus();
      click(link);
      const dialog = await entryDialog();
      fireEvent.keyDown(dialog, { key: 'Escape' });
      await noDialog();
      expect(pathOf(router)).toBe('/admin');
      expect(document.activeElement).toBe(link);
    });

    it('Cancel and the Close button close it without sending anything', async () => {
      const { router } = renderAdmin(`/admin?date=${TODAY}`);
      await dayLoaded();
      click(screen.getByTestId(`admin-row-${IDS.e1}`));
      const dialog = await entryDialog();
      type(screen.getByLabelText(en.entry.ticketsLabel), '41');
      click(within(dialog).getByRole('button', { name: a.entry.cancel }));
      await noDialog();
      expect(pathOf(router)).toBe('/admin');

      click(screen.getByTestId(`admin-row-${IDS.e1}`));
      await entryDialog();
      click(screen.getByRole('button', { name: en.dialog.close }));
      await noDialog();
      expect(pathOf(router)).toBe('/admin');
      expect(calls('PUT', `/api/admin/entries/${IDS.e1}`)).toHaveLength(0);
    });

    it("the browser's Back closes it; Forward opens it again", async () => {
      const { router } = renderAdmin(`/admin?date=${TODAY}`);
      await dayLoaded();
      click(screen.getByTestId(`admin-row-${IDS.e1}`));
      await entryDialog();
      await act(async () => {
        await router.navigate(-1);
      });
      await noDialog();
      expect(pathOf(router)).toBe('/admin');
      await act(async () => {
        await router.navigate(1);
      });
      await entryDialog();
    });

    it('a deep link opens the day with the dialog open; closing it goes to the day, not out of the app', async () => {
      const { router } = renderAdmin(entryUrl(IDS.e3));
      const dialog = await entryDialog('JH05C7781');
      expect(within(dialog).getByText('3 Dec, 12:30 · Rakesh Kumar')).toBeInTheDocument();
      expect(await screen.findByTestId(`admin-row-${IDS.e1}`)).toBeInTheDocument(); // the list is behind it
      click(within(dialog).getByRole('button', { name: a.entry.cancel }));
      await noDialog();
      expect(pathOf(router)).toBe('/admin');
      expect(router.state.location.search).toBe(`?date=${TODAY}`);
    });

    it('Escape and Close wait while a save is on its way', async () => {
      await openEdit();
      type(screen.getByLabelText(en.entry.ticketsLabel), '41');
      type(reasonField(), 'x');
      server.state.sleepFor = 1;
      server.state.sleepOn = `PUT /api/admin/entries/${IDS.e1}`;
      click(button(a.entry.save));
      await waitFor(() => expect(button(a.entry.cancel)).toBeDisabled());
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });
});

describe('admin manage', () => {
  it('an unknown tab goes to Buses', async () => {
    const { router } = renderAdmin('/admin/manage/names');
    await screen.findByText('JH01AB1234');
    expect(pathOf(router)).toBe('/admin/manage/buses');
    expect(tab(a.manage.tabBuses)).toHaveAttribute('aria-selected', 'true');
  });

  it('tabs change the route', async () => {
    const { router } = renderAdmin('/admin/manage/buses');
    click(await tabLoaded(a.manage.tabNames));
    expect(pathOf(router)).toBe('/admin/manage/officers');
    click(tab(a.manage.tabRejected));
    expect(pathOf(router)).toBe('/admin/manage/rejected');
    click(tab(a.manage.tabPassword));
    expect(pathOf(router)).toBe('/admin/manage/password');
  });

  it('Rejected tab lists the rejected uploads', async () => {
    server.state.rejected.push(
      { id: 1, itemId: IDS.busOld, kind: 'bus', op: 'create', code: 'VALIDATION', deviceId: '0193abcd-ef01-7000-8000-00000000a1b2', payload: { regNo: 'JH 99 BAD' }, at: '2026-12-03T08:30:00Z' },
      { id: 2, itemId: IDS.e1, kind: 'entry', op: 'update', code: 'DAY_LOCKED', deviceId: '0193abcd-ef01-7000-8000-00000000a1b2', payload: { tickets: 40, amountPaise: 1200000 }, at: '2026-12-02T10:00:00Z' },
    );
    renderAdmin('/admin/manage/rejected');
    expect(await screen.findByText(a.rejected.intro)).toBeInTheDocument();
    const bus = within(await screen.findByTestId('rejected-1'));
    expect(bus.getByText(a.rejected.titleBusCreate)).toBeInTheDocument();
    expect(bus.getByText('JH 99 BAD')).toBeInTheDocument();
    expect(bus.getByText('Could not be saved')).toHaveClass('ds-flag');
    // The server's code stays, small, on the detail line for support.
    expect(bus.getByText('VALIDATION')).toHaveClass('ds-field__hint');
    expect(bus.getByText('3 Dec, 14:00 · device …a1b2')).toBeInTheDocument();
    const entry = within(screen.getByTestId('rejected-2'));
    expect(entry.getByText(a.rejected.titleEntryUpdate)).toBeInTheDocument();
    expect(entry.getByText('Day closed')).toHaveClass('ds-flag');
    expect(entry.getByText('DAY_LOCKED')).toHaveClass('ds-field__hint');
    expect(entry.getByText('40 tickets · ₹ 12,000.00')).toBeInTheDocument();
    expect(calls('GET', '/api/admin/rejected-items')[0]?.query.toString()).toBe(''); // everything the server keeps
  });

  it('Rejected tab shows vehicles and vehicle passes readably', async () => {
    const dev = '0193abcd-ef01-7000-8000-00000000a1b2';
    server.state.rejected.push(
      { id: 1, itemId: 'veh-1', kind: 'vehicle', op: 'create', code: 'VALIDATION', deviceId: dev, payload: { id: 'veh-1', regNo: 'JH 01 BAD', vehicleTypeId: 'vt-car' }, at: '2026-12-03T08:30:00Z' },
      { id: 2, itemId: 'pass-1', kind: 'pass', op: 'create', code: 'VALIDATION', deviceId: dev, payload: { op: 'create', id: 'pass-1', vehicleId: 'veh-1', officerId: 'o1', vehicleTypeId: 'vt-car', feePaise: 5000, deviceCreatedAt: '2026-12-03T08:00:00.000Z' }, at: '2026-12-03T08:30:00Z' },
      { id: 3, itemId: 'pass-2', kind: 'pass', op: 'void', code: 'DAY_LOCKED', deviceId: dev, payload: { op: 'void', id: 'pass-2', voidReason: 'Entered twice' }, at: '2026-12-03T08:30:00Z' },
    );
    renderAdmin('/admin/manage/rejected');
    const vehicle = within(await screen.findByTestId('rejected-1'));
    expect(vehicle.getByText(a.rejected.titleVehicleCreate)).toBeInTheDocument();
    expect(vehicle.getByText('JH 01 BAD')).toBeInTheDocument();
    const pass = within(screen.getByTestId('rejected-2'));
    expect(pass.getByText(a.rejected.titlePassCreate)).toBeInTheDocument();
    expect(pass.getByText('Fee ₹ 50.00 · 3 Dec, 13:30')).toBeInTheDocument();
    expect(pass.getByText(a.rejected.passNotCounted)).toBeInTheDocument();
    const voided = within(screen.getByTestId('rejected-3'));
    expect(voided.getByText(a.rejected.titlePassVoid)).toBeInTheDocument();
    expect(voided.getByText('Void reason: Entered twice')).toBeInTheDocument();
    expect(voided.queryByText(a.rejected.passNotCounted)).toBeNull();
  });

  it('Rejected tab words every code the server can send, in both languages, and any other as not accepted', async () => {
    const codes = ['VALIDATION', 'NOT_FOUND', 'DAY_LOCKED', 'SOMETHING_NEW'];
    server.state.rejected.push(
      ...codes.map((code, i) => ({ id: i + 1, itemId: `p${i}`, kind: 'pass', op: 'void', code, deviceId: 'dev-a1b2', payload: {}, at: '2026-12-03T08:30:00Z' })),
    );
    const english = renderAdmin('/admin/manage/rejected');
    await screen.findByTestId('rejected-1');
    const words = () => codes.map((_, i) => screen.getByTestId(`rejected-${i + 1}`).querySelector('.ds-flag')!.textContent);
    expect(words()).toEqual(['Could not be saved', 'Not on server', 'Day closed', 'Not accepted']);
    english.unmount();
    await setLanguage('hi');
    renderAdmin('/admin/manage/rejected');
    await screen.findByTestId('rejected-1');
    expect(words()).toEqual(['सेव नहीं हो सका', 'सर्वर पर नहीं मिला', 'दिन बीत चुका', 'स्वीकार नहीं हुआ']);
    expect(screen.getByText('SOMETHING_NEW')).toBeInTheDocument();
  });

  it('Rejected tab says so when there are none', async () => {
    renderAdmin('/admin/manage/rejected');
    expect(await screen.findByText(a.rejected.empty)).toBeInTheDocument();
  });

  it('Buses tab lists buses and saves only the changed fields', async () => {
    renderAdmin('/admin/manage/buses');
    expect(await screen.findByText('JH01AB1234')).toBeInTheDocument();
    expect(screen.getByText('Interstate · Active')).toBeInTheDocument();
    expect(screen.getByText('Intrastate · Deactivated')).toBeInTheDocument();
    click(screen.getByLabelText(`${a.manage.edit} JH01AB1234`));
    type(screen.getByLabelText(a.manage.busRegLabel), 'JH01AB9999');
    click(button(a.manage.saveChanges));
    await waitFor(() => expect(screen.getByText('JH01AB9999')).toBeInTheDocument());
    const puts = calls('PUT', `/api/admin/buses/${IDS.busInter}`);
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toEqual({ regNo: 'JH01AB9999' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(a.saved.bus)).toBeInTheDocument();
  });

  it('the Edit and Rename actions open a dialog over the list: titled, with Close, Cancel and Escape closing it, focus returning to the button', async () => {
    renderAdmin('/admin/manage/buses');
    const edit = await screen.findByLabelText(`${a.manage.edit} JH01AB1234`);
    edit.focus();
    click(edit);
    const dialog = await screen.findByRole('dialog', { name: `Edit bus · JH01AB1234` });
    expect(dialog).toHaveClass('ds-dialog--form', 'ds-sheet');
    expect(dialog).not.toHaveClass('ds-dialog--wide');
    expect(document.activeElement).toBe(within(dialog).getByLabelText(a.manage.busRegLabel));
    expect(screen.getByText('JH05C7781')).toBeInTheDocument(); // the list is still there, in full
    expect(within(dialog).getByRole('button', { name: en.dialog.close })).toHaveClass('ds-iconbtn');
    expect(within(dialog.querySelector('.ds-dialog__actions') as HTMLElement).getAllByRole('button').map((b) => b.textContent)).toEqual([a.manage.cancel, a.manage.saveChanges]);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(edit);

    click(edit);
    click(within(await screen.findByRole('dialog')).getByRole('button', { name: en.dialog.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    click(edit);
    click(within(await screen.findByRole('dialog')).getByRole('button', { name: a.manage.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls('PUT', `/api/admin/buses/${IDS.busInter}`)).toHaveLength(0);
  });

  it('can deactivate a bus from the editor and change its route type', async () => {
    renderAdmin('/admin/manage/buses');
    click(await screen.findByLabelText(`${a.manage.edit} JH05C7781`));
    click(screen.getByRole('switch', { name: a.manage.activeLabel }));
    click(screen.getByRole('radio', { name: 'Interstate' }));
    click(button(a.manage.saveChanges));
    await waitFor(() => expect(calls('PUT', `/api/admin/buses/${IDS.busIntra}`)[0]?.body).toEqual({ busType: 2, isActive: false }));
  });

  it('409_on_bus_rename_shows_already_exists_message', async () => {
    server.state.failNext.set(`PUT /api/admin/buses/${IDS.busInter}`, { status: 409, code: 'CONFLICT' });
    renderAdmin('/admin/manage/buses');
    click(await screen.findByLabelText(`${a.manage.edit} JH01AB1234`));
    type(screen.getByLabelText(a.manage.busRegLabel), 'JH05C7781');
    click(button(a.manage.saveChanges));
    expect(await screen.findByText('That registration is already used by another bus.')).toBeInTheDocument();
    expect(screen.getByLabelText(a.manage.busRegLabel)).toBeInTheDocument(); // editor stays open
  });

  it('Names tab renames, deactivates and restores', async () => {
    renderAdmin('/admin/manage/officers');
    expect(await screen.findByText('Rakesh Kumar')).toBeInTheDocument();
    expect(screen.getByText(a.manage.deactivated)).toBeInTheDocument();

    click(screen.getByLabelText(`${a.manage.rename} Rakesh Kumar`));
    expect(screen.getByRole('dialog', { name: 'Rename · Rakesh Kumar' })).toHaveClass('ds-dialog--form');
    type(screen.getByLabelText(a.manage.nameLabel), 'Rakesh K. Singh');
    click(button(a.manage.saveChanges));
    await screen.findByText('Rakesh K. Singh');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(a.saved.officer)).toBeInTheDocument();

    click(screen.getByLabelText(`${a.manage.deactivate} Rakesh K. Singh`));
    await waitFor(() => expect(screen.queryByLabelText(`${a.manage.deactivate} Rakesh K. Singh`)).toBeNull());
    click(screen.getByLabelText(`${a.manage.restore} Sunita Devi`));
    await waitFor(() => expect(screen.getByLabelText(`${a.manage.deactivate} Sunita Devi`)).toBeInTheDocument());
    const bodies = [...calls('PUT', `/api/admin/officers/${IDS.offA}`), ...calls('PUT', `/api/admin/officers/${IDS.offB}`)].map((c) => c.body);
    expect(bodies).toEqual([{ name: 'Rakesh K. Singh' }, { isActive: false }, { isActive: true }]);
  });

  it('409_on_name_rename_shows_already_exists_message', async () => {
    server.state.failNext.set(`PUT /api/admin/officers/${IDS.offA}`, { status: 409, code: 'CONFLICT' });
    renderAdmin('/admin/manage/officers');
    click(await screen.findByLabelText(`${a.manage.rename} Rakesh Kumar`));
    type(screen.getByLabelText(a.manage.nameLabel), 'Sunita Devi');
    click(button(a.manage.saveChanges));
    expect(within(await screen.findByRole('dialog')).getByText('That name already exists.')).toBeInTheDocument(); // in the dialog, which stays open
  });

  it('password_change_needs_matching_confirmation_and_8_characters, then confirms the counter is signed out everywhere', async () => {
    renderAdmin('/admin/manage/password');
    expect(await screen.findByText(a.password.title)).toBeInTheDocument();
    expect(screen.getByText(a.password.note)).toBeInTheDocument();
    expect(screen.getByLabelText(a.password.newLabel)).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText(a.password.confirmLabel)).toHaveAttribute('type', 'password');
    const fill = (p: string, c: string) => {
      type(screen.getByLabelText(a.password.newLabel), p);
      type(screen.getByLabelText(a.password.confirmLabel), c);
    };
    const put = () => calls('PUT', '/api/admin/officer-password');

    fill('short', 'short');
    click(button(a.password.save));
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    fill('longenough1', 'longenough2');
    click(button(a.password.save));
    expect(screen.getByText(a.password.mismatch)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(put()).toHaveLength(0);

    fill('longenough1', 'longenough1');
    click(button(a.password.save));
    const dialog = await screen.findByRole('dialog', { name: a.password.confirmTitle });
    expect(dialog).toHaveTextContent('The counter will be signed out on every device.');
    expect(put()).toHaveLength(0); // nothing is sent before the admin agrees
    click(within(dialog).getByRole('button', { name: a.manage.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(put()).toHaveLength(0);

    click(button(a.password.save));
    await doubleClick(within(await screen.findByRole('dialog')).getByRole('button', { name: a.password.confirmAction }));
    expect(await screen.findByText(a.password.done)).toBeInTheDocument();
    expect(put()).toHaveLength(1);
    expect(put()[0]?.body).toEqual({ newPassword: 'longenough1' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByLabelText(a.password.newLabel) as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(a.password.mismatch)).toBeNull();
  });

  it('Buses, Names and Password forms show the offline notice and Retry repeats the change', async () => {
    const { router } = renderAdmin('/admin/manage/buses');
    click(await screen.findByLabelText(`${a.manage.edit} JH01AB1234`));
    type(screen.getByLabelText(a.manage.busRegLabel), 'JH01AB7777');
    server.state.offline = true;
    click(button(a.manage.saveChanges));
    await screen.findByText(a.needsInternet);
    expect(button(a.manage.saveChanges)).toBeDisabled();
    server.state.offline = false;
    click(button(a.retry));
    await waitFor(() => expect(screen.getByText('JH01AB7777')).toBeInTheDocument());
    expect(screen.queryByText(a.needsInternet)).toBeNull();

    click(tab(a.manage.tabNames));
    click(await screen.findByLabelText(`${a.manage.rename} Sunita Devi`));
    type(screen.getByLabelText(a.manage.nameLabel), 'Sunita D');
    server.state.offline = true;
    click(button(a.manage.saveChanges));
    await screen.findByText(a.needsInternet);
    server.state.offline = false;
    click(button(a.retry));
    await screen.findByText('Sunita D');

    click(tab(a.manage.tabPassword));
    type(await screen.findByLabelText(a.password.newLabel), 'longenough1');
    type(screen.getByLabelText(a.password.confirmLabel), 'longenough1');
    server.state.offline = true;
    click(button(a.password.save));
    click(within(await screen.findByRole('dialog')).getByRole('button', { name: a.password.confirmAction }));
    await screen.findByText(a.needsInternet);
    expect(button(a.password.save)).toBeDisabled();
    server.state.offline = false;
    click(button(a.retry));
    expect(await screen.findByText(a.password.done)).toBeInTheDocument();
    expect(pathOf(router)).toBe('/admin/manage/password');
  });

  it('every save is disabled while the browser is offline', async () => {
    renderAdmin('/admin/manage/buses');
    click(await screen.findByLabelText(`${a.manage.edit} JH01AB1234`));
    type(screen.getByLabelText(a.manage.busRegLabel), 'JH01AB7777');
    act(() => setOnline(false));
    expect(screen.getByText(a.needsInternet)).toBeInTheDocument();
    expect(button(a.manage.saveChanges)).toBeDisabled();
    click(button(a.manage.cancel));
    click(tab(a.manage.tabNames));
    expect(await screen.findByLabelText(`${a.manage.deactivate} Rakesh Kumar`)).toBeDisabled();
    click(tab(a.manage.tabPassword));
    expect(button(a.password.save)).toBeDisabled();
    expect(calls('PUT', `/api/admin/buses/${IDS.busInter}`)).toHaveLength(0);
  });

  it('limits in the messages come from the limits, not the text', async () => {
    renderAdmin('/admin/manage/officers');
    click(await screen.findByLabelText(`${a.manage.rename} Rakesh Kumar`));
    type(screen.getByLabelText(a.manage.nameLabel), '   ');
    click(button(a.manage.saveChanges));
    expect(screen.getByText('Enter a name of up to 80 characters.')).toBeInTheDocument();
    click(button(a.manage.cancel));
    click(tab(a.manage.tabPassword));
    click(await screen.findByRole('button', { name: a.password.save }));
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
  });

  it('offline on a Manage tab shows the offline notice with Retry', async () => {
    renderAdmin('/admin/manage/buses');
    await screen.findByText('JH01AB1234');
    server.state.offline = true;
    click(tab(a.manage.tabNames));
    expect(await screen.findByText(a.needsInternet)).toBeInTheDocument();
    server.state.offline = false;
    click(button(a.retry));
    expect(await screen.findByText('Rakesh Kumar')).toBeInTheDocument();
  });
});

const NOW_ISO = '2026-12-03T08:30:00.000Z';
