import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { newAdminServer, renderAdmin, renderOfficer, setOnline, setViewport, useAdminClock } from '../helpers/adminEnv';
import type { FakeAdminServer } from '../helpers/fakeAdminServer';
import { VT } from '../helpers/feeFixtures';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

let server: FakeAdminServer;
beforeEach(() => {
  useAdminClock(); // 3 Dec 2026, 14:00 IST
  setViewport(390);
  server = newAdminServer();
  msw.use(...server.handlers);
});
afterEach(() => {
  msw.resetHandlers();
  vi.useRealTimers();
  delete (navigator as { onLine?: boolean }).onLine;
});

const s = en.settings;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const click = (el: HTMLElement) => fireEvent.click(el);
const button = (name: string) => screen.getByRole('button', { name });
const loaded = () => screen.findByTestId(`fee-type-${VT.car}`);
const feeCalls = () => server.callsTo('POST', '/api/fees/changes');

async function openChangeFee() {
  await loaded();
  click(button(s.changeFee));
  await screen.findByRole('button', { name: s.saveFee });
}
const fillFee = (typeName: string, fee: string, from?: string, reason?: string) => {
  click(screen.getByRole('radio', { name: typeName }));
  type(screen.getByLabelText(s.feeLabel), fee);
  if (from) type(screen.getByLabelText(s.fromLabel), from);
  if (reason) type(screen.getByLabelText(s.reasonLabel), reason);
};

describe('settings: fee list', () => {
  it('shows the current fee per type and the history', async () => {
    renderAdmin('/settings');
    const car = await loaded();
    expect(screen.getByRole('heading', { name: s.title })).toBeInTheDocument();
    expect(within(car).getByText('Car')).toBeInTheDocument();
    expect(within(car).getByText('₹ 50.00')).toBeInTheDocument();
    expect(within(screen.getByTestId(`fee-type-${VT.busIntra}`)).getByText('₹ 150.00')).toBeInTheDocument();
    expect(server.callsTo('GET', '/api/fees')).toHaveLength(1);
  });

  it('shows an upcoming change as "Upcoming: ₹60 from 15 Dec" and keeps today\'s fee as the current one', async () => {
    server.state.fees.push({ id: 'fee-up', vehicleTypeId: VT.car, feePaise: 6000, effectiveFrom: '2026-12-15', changedByRole: 'Admin', officerName: null, reason: null, createdAt: '2026-12-02T10:00:00.000Z' });
    renderAdmin('/settings');
    const car = await loaded();
    expect(within(car).getByText('Upcoming: ₹60 from 15 Dec')).toBeInTheDocument();
    expect(within(car).getByText('₹ 50.00')).toBeInTheDocument();
  });

  it('lists the history newest first with fee, effective date, who and when, and the reason', async () => {
    server.state.fees.push(
      { id: 'fee-a', vehicleTypeId: VT.car, feePaise: 6000, effectiveFrom: '2026-12-10', changedByRole: 'Officer', officerName: 'Rakesh Kumar', reason: 'Toll revision', createdAt: '2026-12-02T10:00:00.000Z' },
      { id: 'fee-b', vehicleTypeId: VT.tempo, feePaise: 2500, effectiveFrom: '2026-12-03', changedByRole: 'Admin', officerName: null, reason: null, createdAt: '2026-12-03T05:00:00.000Z' },
    );
    for (const f of server.state.fees) if (f.changedByRole === 'System') f.createdAt = '2026-11-01T00:00:00.000Z';
    renderAdmin('/settings');
    await loaded();
    const items = within(screen.getByRole('list', { name: s.historyTitle })).getAllByRole('listitem');
    expect(items).toHaveLength(2); // the seeded starting fees are not listed
    expect(items.slice(0, 2).map((li) => li.getAttribute('data-testid'))).toEqual(['fee-history-fee-b', 'fee-history-fee-a']); // 3 Dec 10:30, then 2 Dec 15:30 IST
    const b = within(screen.getByTestId('fee-history-fee-b'));
    expect(b.getByText('Tempo from 3 Dec')).toBeInTheDocument();
    expect(b.getByText('₹ 25.00')).toBeInTheDocument();
    // Who and when have a line of their own, so a narrow screen never squeezes them.
    expect(b.getByText('Admin · 3 Dec, 10:30')).toHaveClass('ds-fees__who');
    expect(b.getByText('Admin · 3 Dec, 10:30')).toBeInTheDocument();
    const a = within(screen.getByTestId('fee-history-fee-a'));
    expect(a.getByText('Car from 10 Dec')).toBeInTheDocument();
    expect(a.getByText('Rakesh Kumar · 2 Dec, 15:30')).toBeInTheDocument();
    expect(a.getByText('Reason: Toll revision')).toBeInTheDocument();
    expect(screen.queryByTestId('fee-history-fee-car')).toBeNull();
    expect(screen.queryByText(/^System · /)).toBeNull();
  });
});

describe('settings: online only', () => {
  it('offline: shows the notice and turns every save off', async () => {
    setOnline(false);
    renderAdmin('/settings');
    await loaded();
    expect(screen.getByText(en.settings.needsInternet).closest('.ds-banner')).toHaveClass('ds-banner--neutral');
    click(button(s.changeFee));
    fillFee('Car', '60');
    expect(button(s.saveFee)).toBeDisabled();
    click(button(s.cancel));
    click(button(s.addType));
    type(screen.getByLabelText(s.nameLabel), 'Trailer');
    type(screen.getByLabelText(s.firstFeeLabel), '90');
    expect(button(s.addType)).toBeDisabled();
    click(button(s.cancel));
    expect(button(`${s.deactivate} Car`)).toBeDisabled();
    expect(feeCalls()).toHaveLength(0);
    act(() => setOnline(true));
    expect(screen.queryByText(en.settings.needsInternet)).toBeNull();
    click(button(s.changeFee));
    fillFee('Car', '60');
    expect(button(s.saveFee)).toBeEnabled();
  });
});

describe('settings: opened offline', () => {
  it('shows one notice, not two, when the list cannot load', async () => {
    setOnline(false);
    server.state.offline = true;
    renderAdmin('/settings');
    await screen.findByRole('button', { name: en.admin.retry });
    expect(screen.getAllByText(en.settings.needsInternet)).toHaveLength(1);
  });

  it('shows one notice when the list loads from the cache of the connection', async () => {
    setOnline(false);
    renderAdmin('/settings');
    await loaded();
    expect(screen.getAllByText(en.settings.needsInternet)).toHaveLength(1);
  });
});

describe('settings: change a fee', () => {
  it('refuses a past date on the client and sends nothing', async () => {
    renderAdmin('/settings');
    await openChangeFee();
    fillFee('Car', '60', '2026-12-02');
    expect(screen.getByText(s.errPast)).toBeInTheDocument();
    expect(button(s.saveFee)).toBeDisabled();
    fireEvent.submit(document.getElementById(button(s.saveFee).getAttribute('form')!)!); // Enter in a field (the button is in the footer, tied to the form)
    expect(feeCalls()).toHaveLength(0);
  });

  it('the date field cannot go before today', async () => {
    renderAdmin('/settings');
    await openChangeFee();
    const from = screen.getByLabelText(s.fromLabel) as HTMLInputElement;
    expect(from).toHaveAttribute('min', '2026-12-03');
    expect(from.value).toBe('2026-12-03');
  });

  it('the admin saves a fee from a future date; no officer is sent; the list shows it as upcoming', async () => {
    renderAdmin('/settings');
    await openChangeFee();
    fillFee('Car', '60', '2026-12-15', 'Toll revision');
    click(button(s.saveFee));
    await screen.findByText('Upcoming: ₹60 from 15 Dec');
    expect(feeCalls()[0]?.body).toEqual({ vehicleTypeId: VT.car, feePaise: 6000, effectiveFrom: '2026-12-15', reason: 'Toll revision' });
    expect(screen.queryByRole('dialog')).toBeNull(); // the dialog closed
    expect(screen.getByText(s.feeSaved)).toBeInTheDocument(); // and said so
  });

  it('Change fee and Add vehicle type open dialogs over the fee list; Cancel, Close and Escape close them', async () => {
    renderAdmin('/settings');
    await loaded();
    const trigger = button(s.changeFee);
    trigger.focus();
    click(trigger);
    let dialog = await screen.findByRole('dialog', { name: s.changeFee });
    expect(dialog).toHaveClass('ds-dialog--form', 'ds-sheet');
    expect(document.querySelector('.ds-card')).toBeNull(); // the form is not a card inside the dialog
    expect(within(dialog.querySelector('.ds-dialog__actions') as HTMLElement).getAllByRole('button').map((b) => b.textContent)).toEqual([s.cancel, s.saveFee]);
    expect(screen.getByTestId(`fee-type-${VT.car}`)).toBeInTheDocument(); // the list is behind it
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);

    click(button(s.addType));
    dialog = await screen.findByRole('dialog', { name: s.addType });
    click(within(dialog).getByRole('button', { name: en.dialog.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    click(button(s.changeFee));
    click(within(await screen.findByRole('dialog')).getByRole('button', { name: s.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(feeCalls()).toHaveLength(0);
  });

  it('accepts today and an amount with paise, converted exactly', async () => {
    renderAdmin('/settings');
    await openChangeFee();
    fillFee('Goods vehicle', '55.50');
    click(button(s.saveFee));
    await waitFor(() => expect(feeCalls()).toHaveLength(1));
    expect(feeCalls()[0]?.body).toMatchObject({ vehicleTypeId: VT.goods, feePaise: 5550, effectiveFrom: '2026-12-03' });
    expect(feeCalls()[0]?.body).not.toHaveProperty('reason');
    expect(await within(screen.getByTestId(`fee-type-${VT.goods}`)).findByText('₹ 55.50')).toBeInTheDocument();
  });

  it('refuses a fee with more than two decimals or no number', async () => {
    renderAdmin('/settings');
    await openChangeFee();
    fillFee('Car', '60.555');
    expect(screen.getByText(en.entry.errAmountDecimals)).toBeInTheDocument();
    expect(button(s.saveFee)).toBeDisabled();
    type(screen.getByLabelText(s.feeLabel), '');
    expect(button(s.saveFee)).toBeDisabled();
  });

  it('the counter officer sends the duty officer, and the counter\'s own fee copy is refreshed', async () => {
    const { db, env } = await renderOfficer('/settings');
    await openChangeFee();
    fillFee('Car', '60', '2026-12-15');
    click(button(s.saveFee));
    await screen.findByText('Upcoming: ₹60 from 15 Dec');
    expect(feeCalls()[0]?.body).toEqual({ vehicleTypeId: VT.car, feePaise: 6000, effectiveFrom: '2026-12-15', officerId: env.officer.id });
    await waitFor(async () => expect((await db.feeHistory.toArray()).some((r) => r.feePaise === 6000 && r.effectiveFrom === '2026-12-15')).toBe(true));
  });

  it('a rejected change shows a message and keeps the form', async () => {
    server.state.failNext.set('POST /api/fees/changes', { status: 400, code: 'VALIDATION' });
    renderAdmin('/settings');
    await openChangeFee();
    fillFee('Car', '60');
    click(button(s.saveFee));
    expect(await screen.findByText(s.rejected)).toBeInTheDocument();
    expect(button(s.saveFee)).toBeInTheDocument();
  });

  it('a connection that drops during the save shows the offline notice and can retry', async () => {
    renderAdmin('/settings');
    await openChangeFee();
    fillFee('Car', '60');
    server.state.offline = true;
    click(button(s.saveFee));
    expect(await screen.findByText(en.settings.needsInternet)).toBeInTheDocument();
    expect(button(s.saveFee)).toBeDisabled();
    server.state.offline = false;
    click(button(en.admin.retry));
    await waitFor(() => expect(feeCalls()).toHaveLength(1));
  });
});

describe('settings: vehicle types', () => {
  it('adds a type with its first fee; the officer sends the duty officer', async () => {
    const { env } = await renderOfficer('/settings');
    await loaded();
    click(button(s.addType));
    type(screen.getByLabelText(s.nameLabel), 'Trailer');
    type(screen.getByLabelText(s.firstFeeLabel), '90');
    click(button(s.addType));
    await screen.findByText('Trailer');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(s.typeAdded)).toBeInTheDocument();
    expect(server.callsTo('POST', '/api/vehicle-types')[0]?.body).toEqual({ name: 'Trailer', feePaise: 9000, officerId: env.officer.id });
  });

  it('a duplicate name is explained', async () => {
    renderAdmin('/settings');
    await loaded();
    click(button(s.addType));
    type(screen.getByLabelText(s.nameLabel), 'car');
    type(screen.getByLabelText(s.firstFeeLabel), '90');
    click(button(s.addType));
    expect(within(await screen.findByRole('dialog')).getByText(s.typeConflict)).toBeInTheDocument(); // in the dialog, which stays open
  });

  it('deactivates and restores a type', async () => {
    renderAdmin('/settings');
    await loaded();
    click(button(`${s.deactivate} Tempo`));
    await within(screen.getByTestId(`fee-type-${VT.tempo}`)).findByText(s.deactivated);
    expect(server.callsTo('PUT', `/api/vehicle-types/${VT.tempo}/active`)[0]?.body).toEqual({ isActive: false });
    click(button(`${s.restore} Tempo`));
    await waitFor(() => expect(within(screen.getByTestId(`fee-type-${VT.tempo}`)).queryByText(s.deactivated)).toBeNull());
    expect(server.callsTo('PUT', `/api/vehicle-types/${VT.tempo}/active`)[1]?.body).toEqual({ isActive: true });
  });
});

describe('settings: reaching it', () => {
  it('the counter home screens and the admin Daily record link to /settings', async () => {
    const counter = await renderOfficer('/');
    expect(await screen.findByRole('link', { name: s.link })).toHaveAttribute('href', '/settings');
    counter.unmount();
    renderAdmin('/admin');
    expect(await screen.findByRole('link', { name: en.admin.settingsLink })).toHaveAttribute('href', '/settings');
  });
});
