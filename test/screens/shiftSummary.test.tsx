import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { newAdminServer, renderAdmin, setOnline, setViewport, TODAY, useAdminClock } from '../helpers/adminEnv';
import type { FakeAdminServer, FDeposit } from '../helpers/fakeAdminServer';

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

const sh = en.admin.shift;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const click = (el: HTMLElement) => fireEvent.click(el);
const card = async (shift: 'morning' | 'evening') => within(await screen.findByTestId(`shift-${shift}`));

// Seed: morning expects ₹ 1,050.00 (tickets ₹ 1,000.00 + passes ₹ 50.00); evening ₹ 12,720.00 (₹ 12,600.00 + ₹ 120.00).
const deposit = (shift: 'morning' | 'evening', amountPaise: number, expectedAtRecordingPaise: number): FDeposit => ({
  id: `dep-${shift}`,
  date: TODAY,
  shift,
  amountPaise,
  expectedAtRecordingPaise,
  note: shift === 'morning' ? 'Bank slip 17' : null,
  recordedAt: '2026-12-03T07:00:00.000Z',
  updatedAt: '2026-12-03T07:00:00.000Z',
});

describe('shift summary: states', () => {
  it('shows expected with its two parts and "Not deposited yet" before any deposit', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    expect(m.getByRole('heading', { name: en.pass.morning })).toBeInTheDocument();
    expect(m.getByText(sh.expected)).toBeInTheDocument();
    expect(m.getByTestId('shift-expected')).toHaveTextContent('₹ 1,050.00');
    expect(m.getByTestId('shift-tickets')).toHaveTextContent(`${sh.tickets}₹ 1,000.00`);
    expect(m.getByTestId('shift-passes')).toHaveTextContent(`${sh.passes}₹ 50.00`);
    expect(m.getByText(sh.notDeposited).closest('.ds-shift__diff')).toHaveClass('ds-shift__diff--neutral');
    expect(m.queryByTestId('shift-deposited')).toBeNull();
    expect(m.getByRole('button', { name: sh.record })).toBeInTheDocument();
    expect(m.queryByRole('button', { name: sh.correct })).toBeNull();
    const e = await card('evening');
    expect(e.getByTestId('shift-expected')).toHaveTextContent('₹ 12,720.00');
    expect(server.callsTo('GET', '/api/admin/shifts')[0]?.query.get('date')).toBe(TODAY);
  });

  it('settled when the deposit equals expected (zero difference)', async () => {
    server.state.deposits.push(deposit('morning', 105000, 105000));
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    expect(m.getByTestId('shift-deposited')).toHaveTextContent('₹ 1,050.00');
    expect(m.getByText(sh.settled).closest('.ds-shift__diff')).toHaveClass('ds-shift__diff--ok');
    expect(m.queryByText(/Changed since deposit/)).toBeNull();
    expect(m.getByText(en.admin.shift.noteLine.replace('{{note}}', 'Bank slip 17'))).toBeInTheDocument();
    expect(m.getByRole('button', { name: sh.correct })).toBeInTheDocument();
    expect(m.queryByRole('button', { name: sh.record })).toBeNull();
  });

  it('a shortfall is danger, with the amount short', async () => {
    server.state.deposits.push(deposit('morning', 100000, 105000));
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    const diff = m.getByText('Short ₹ 50.00').closest('.ds-shift__diff');
    expect(diff).toHaveClass('ds-shift__diff--danger');
  });

  it('an excess is warn, with the amount over', async () => {
    server.state.deposits.push(deposit('morning', 110000, 105000));
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    expect(m.getByText('Excess ₹ 50.00').closest('.ds-shift__diff')).toHaveClass('ds-shift__diff--warn');
  });

  it('shows "Changed since deposit" with its sign when records changed after the deposit', async () => {
    server.state.deposits.push(deposit('morning', 100000, 100000), deposit('evening', 1280000, 1290000));
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    expect(m.getByText('Changed since deposit: +₹ 50.00')).toHaveClass('ds-shift__changed');
    expect(m.getByText('Short ₹ 50.00')).toBeInTheDocument(); // 1,000.00 deposited, 1,050.00 expected
    const e = await card('evening');
    expect(e.getByText('Changed since deposit: −₹ 180.00')).toBeInTheDocument();
    expect(e.getByText('Excess ₹ 80.00')).toBeInTheDocument();
  });
});

describe('shift summary: record a deposit', () => {
  it('records amount and note for the shift; the card then shows the result', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.record }));
    type(screen.getByLabelText(sh.amountLabel), '1050');
    type(screen.getByLabelText(sh.noteLabel), 'Bank slip 17');
    click(screen.getByRole('button', { name: sh.save }));
    await waitFor(() => expect(m.getByText(sh.settled)).toBeInTheDocument());
    expect(server.callsTo('POST', '/api/admin/deposits')[0]?.body).toEqual({ date: TODAY, shift: 'morning', amountPaise: 105000, note: 'Bank slip 17' });
    expect(m.getByRole('button', { name: sh.correct })).toBeInTheDocument();
    expect(screen.queryByLabelText(sh.amountLabel)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull(); // saving closed the dialog
    expect(screen.getByText(en.admin.saved.deposit)).toBeInTheDocument(); // and said so
  });

  it('Record deposit opens a dialog over the day: titled by the shift, Close / Cancel / Escape close it and focus goes back to the button', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    const open = m.getByRole('button', { name: sh.record });
    open.focus();
    click(open);
    const dialog = await screen.findByRole('dialog', { name: `${sh.record} · ${en.pass.morning}` });
    expect(dialog).toHaveClass('ds-dialog--form', 'ds-sheet');
    expect(dialog).not.toHaveClass('ds-dialog--wide');
    expect(document.activeElement).toBe(within(dialog).getByLabelText(sh.amountLabel));
    expect(within(dialog.querySelector('.ds-dialog__actions') as HTMLElement).getAllByRole('button').map((b) => b.textContent)).toEqual([sh.cancel, sh.save]);
    expect(screen.getByTestId('shift-evening')).toBeInTheDocument(); // the day is still there behind it
    type(screen.getByLabelText(sh.amountLabel), '5');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(open);

    click(open);
    expect((screen.getByLabelText(sh.amountLabel) as HTMLInputElement).value).toBe(''); // what was typed is gone
    click(within(screen.getByRole('dialog')).getByRole('button', { name: en.dialog.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.callsTo('POST', '/api/admin/deposits')).toHaveLength(0);
  });

  it('the offline notice shows inside the dialog, which stays open', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.record }));
    type(screen.getByLabelText(sh.amountLabel), '1050');
    server.state.offline = true;
    click(screen.getByRole('button', { name: sh.save }));
    expect(await within(screen.getByRole('dialog')).findByText(en.admin.needsInternet)).toBeInTheDocument();
    server.state.offline = false;
    click(within(screen.getByRole('dialog')).getByRole('button', { name: en.admin.retry }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.callsTo('POST', '/api/admin/deposits')).toHaveLength(1);
  });

  it('converts rupees with paise exactly and refuses more than two decimals', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.record }));
    type(screen.getByLabelText(sh.amountLabel), '1049.505');
    expect(screen.getByText(en.entry.errAmountDecimals)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: sh.save })).toBeDisabled();
    type(screen.getByLabelText(sh.amountLabel), '1049.50');
    click(screen.getByRole('button', { name: sh.save }));
    await waitFor(() => expect(server.callsTo('POST', '/api/admin/deposits')).toHaveLength(1));
    expect(server.callsTo('POST', '/api/admin/deposits')[0]?.body).toEqual({ date: TODAY, shift: 'morning', amountPaise: 104950 }); // no note
  });

  it('a second deposit for the shift (409) shows the one that exists', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.record }));
    type(screen.getByLabelText(sh.amountLabel), '900');
    server.state.deposits.push(deposit('morning', 105000, 105000)); // another admin recorded it meanwhile
    server.state.failNext.set('POST /api/admin/deposits', { status: 409, code: 'CONFLICT' });
    click(screen.getByRole('button', { name: sh.save }));
    expect(await screen.findByText(sh.exists)).toBeInTheDocument();
    await waitFor(() => expect(m.getByText(sh.settled)).toBeInTheDocument());
    expect(m.getByRole('button', { name: sh.correct })).toBeInTheDocument();
  });

  it('is online only: offline turns the save off', async () => {
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.record }));
    type(screen.getByLabelText(sh.amountLabel), '1050');
    act(() => setOnline(false));
    expect(screen.getByRole('button', { name: sh.save })).toBeDisabled();
    expect(server.callsTo('POST', '/api/admin/deposits')).toHaveLength(0);
  });

  it('a future date in the link opens today, so a deposit is never dated in the future', async () => {
    renderAdmin('/admin?date=2026-12-09');
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.record }));
    type(screen.getByLabelText(sh.amountLabel), '10');
    click(screen.getByRole('button', { name: sh.save }));
    await waitFor(() => expect(server.callsTo('POST', '/api/admin/deposits')).toHaveLength(1));
    expect(server.callsTo('POST', '/api/admin/deposits')[0]?.body?.date).toBe(TODAY);
  });
});

describe('shift summary: correct a deposit', () => {
  it('needs a reason; sends amount, note and reason; the card follows', async () => {
    server.state.deposits.push(deposit('morning', 100000, 105000));
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.correct }));
    expect(screen.getByRole('dialog', { name: `${sh.correct} · ${en.pass.morning}` })).toBeInTheDocument();
    expect((screen.getByLabelText(sh.amountLabel) as HTMLInputElement).value).toBe('1000');
    expect((screen.getByLabelText(sh.noteLabel) as HTMLInputElement).value).toBe('Bank slip 17');
    type(screen.getByLabelText(sh.amountLabel), '1050');
    expect(screen.getByRole('button', { name: sh.save })).toBeDisabled(); // no reason yet
    type(screen.getByLabelText(sh.reasonLabel), '   ');
    expect(screen.getByRole('button', { name: sh.save })).toBeDisabled();
    type(screen.getByLabelText(sh.reasonLabel), 'Slip misread');
    click(screen.getByRole('button', { name: sh.save }));
    await waitFor(() => expect(m.getByText(sh.settled)).toBeInTheDocument());
    expect(server.callsTo('PUT', '/api/admin/deposits/dep-morning')[0]?.body).toEqual({ amountPaise: 105000, note: 'Bank slip 17', reason: 'Slip misread' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(en.admin.saved.depositCorrected)).toBeInTheDocument();
  });

  it('a correction clears "Changed since deposit" (the server re-snapshots the expected cash)', async () => {
    server.state.deposits.push(deposit('morning', 100000, 100000)); // a ₹ 50.00 pass came in after the deposit
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    expect(m.getByText('Changed since deposit: +₹ 50.00')).toBeInTheDocument();
    click(m.getByRole('button', { name: sh.correct }));
    type(screen.getByLabelText(sh.amountLabel), '1050');
    type(screen.getByLabelText(sh.reasonLabel), 'Late pass paid in');
    click(screen.getByRole('button', { name: sh.save }));
    await waitFor(() => expect(m.getByText(sh.settled)).toBeInTheDocument());
    expect(m.queryByText(/Changed since deposit/)).toBeNull();
  });

  it('a note that is cleared is sent as no note', async () => {
    server.state.deposits.push(deposit('morning', 100000, 105000));
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.correct }));
    type(screen.getByLabelText(sh.noteLabel), '');
    type(screen.getByLabelText(sh.reasonLabel), 'Remove note');
    click(screen.getByRole('button', { name: sh.save }));
    await waitFor(() => expect(server.callsTo('PUT', '/api/admin/deposits/dep-morning')).toHaveLength(1));
    expect(server.callsTo('PUT', '/api/admin/deposits/dep-morning')[0]?.body).toEqual({ amountPaise: 100000, reason: 'Remove note' });
  });

  it('the cancel button closes the dialog without a request', async () => {
    server.state.deposits.push(deposit('morning', 100000, 105000));
    renderAdmin(`/admin?date=${TODAY}`);
    const m = await card('morning');
    click(m.getByRole('button', { name: sh.correct }));
    click(screen.getByRole('button', { name: sh.cancel }));
    expect(screen.queryByLabelText(sh.amountLabel)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.callsTo('PUT', '/api/admin/deposits/dep-morning')).toHaveLength(0);
  });
});

describe('module switch on the Daily record', () => {
  it('switches between Ticket Entries and Vehicle Pass, keeping the date', async () => {
    renderAdmin('/admin?date=2026-12-02');
    await screen.findByTestId('shift-morning');
    const nav = screen.getByRole('navigation', { name: en.pass.moduleLabel });
    expect(within(nav).getByRole('link', { name: en.pass.tabEntries })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: en.pass.tabPass })).toHaveAttribute('href', '/admin/passes?date=2026-12-02');
    expect(within(nav).getByRole('link', { name: en.pass.tabEntries })).toHaveAttribute('href', '/admin?date=2026-12-02');
  });
});

describe('shift summary: when it cannot load', () => {
  it('says so once, without a second "needs internet" notice, and reloads on request', async () => {
    server.state.failNext.set('GET /api/admin/shifts', { status: 500, code: 'INTERNAL' });
    renderAdmin(`/admin?date=${TODAY}`);
    expect(await screen.findByText(sh.notLoaded)).toBeInTheDocument();
    click(screen.getByRole('button', { name: sh.tryAgain }));
    expect(await screen.findByTestId('shift-morning')).toBeInTheDocument();
    expect(screen.queryByText(sh.notLoaded)).toBeNull();
  });
});
