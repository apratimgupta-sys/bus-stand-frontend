import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DayLockedError } from '@/core/errors';
import en from '@/i18n/en.json';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { counterEnv, pathOf, renderApp } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
import { openTestDb } from '../helpers/testDb';

const nudge = vi.spyOn(syncScheduler, 'nudge');
const NOW = '2026-12-03T08:30:00Z'; // 14:00 IST, 3 Dec

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  nudge.mockReset();
  nudge.mockImplementation(() => {});
});
afterEach(() => {
  resetSyncForTests();
  vi.useRealTimers();
});

const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

async function makeEntry() {
  const db = openTestDb();
  const env = await counterEnv(db);
  const entry = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 42, amountPaise: 1260000 });
  return { db, env, entry };
}
const voidBtn = () => screen.getByRole('button', { name: en.detail.void });
const editLink = () => screen.getByRole('link', { name: en.detail.edit });

describe('Entry detail', () => {
  it('shows the entry, its type chip and the detail list', async () => {
    const { db, entry } = await makeEntry();
    renderApp(`/entry/${entry.id}`, { db });
    expect(await screen.findByText('JH01AB1234')).toBeInTheDocument();
    expect(screen.getByText('Interstate')).toHaveClass('ds-chip', 'ds-chip--inter');
    expect(within(screen.getByTestId('detail-tickets')).getByText('42')).toBeInTheDocument();
    expect(within(screen.getByTestId('detail-amount')).getByText('₹ 12,600.00')).toBeInTheDocument();
    expect(screen.getByText('3 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('14:00')).toBeInTheDocument();
    expect(screen.getByText('Rakesh Kumar')).toBeInTheDocument();
    expect(screen.getByText(en.counter.statusPending)).toBeInTheDocument();
    expect(editLink()).toHaveAttribute('href', `/entry/${entry.id}/edit`);
    expect(voidBtn()).toBeEnabled();
    expect(screen.queryByText(en.detail.closed)).toBeNull();
  });

  it('edit and void are offered only on the entry\'s IST date; yesterday shows the closed banner', async () => {
    const { db, entry } = await makeEntry();
    vi.setSystemTime(new Date('2026-12-04T05:00:00Z')); // next day, 10:30 IST
    renderApp(`/entry/${entry.id}`, { db });
    const banner = (await screen.findByText(en.detail.closed)).closest('.ds-banner');
    expect(banner).toHaveClass('ds-banner--neutral');
    expect(en.detail.closed).toBe('This day is closed. Only an admin can change it.');
    expect(screen.queryByRole('link', { name: en.detail.edit })).toBeNull();
    expect(screen.queryByRole('button', { name: en.detail.void })).toBeNull();
  });

  it('is still editable at 23:59 IST on its day and locked at 00:01', async () => {
    const { db, env } = await makeEntry();
    vi.setSystemTime(new Date('2026-12-03T18:00:00Z')); // 23:30 IST
    const late = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 1, amountPaise: 100 });
    vi.setSystemTime(new Date('2026-12-03T18:29:00Z')); // 23:59 IST
    const first = renderApp(`/entry/${late.id}`, { db });
    expect(await screen.findByRole('link', { name: en.detail.edit })).toBeInTheDocument();
    first.unmount();
    vi.setSystemTime(new Date('2026-12-03T18:31:00Z')); // 00:01 IST, 4 Dec
    renderApp(`/entry/${late.id}`, { db });
    expect(await screen.findByText(en.detail.closed)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: en.detail.edit })).toBeNull();
  });

  it('an entry refused by the server shows the needs-admin panel', async () => {
    const { db, entry } = await makeEntry();
    await db.entries.update(entry.id, { syncState: 'needsAdmin' });
    renderApp(`/entry/${entry.id}`, { db });
    const panel = (await screen.findByText(en.detail.needsAdmin)).closest('.ds-banner');
    expect(panel).toHaveClass('ds-banner--danger');
    expect(panel).toHaveAttribute('role', 'alert');
    expect(within(panel as HTMLElement).getByText(en.detail.needsAdminTitle)).toBeInTheDocument();
    expect(screen.getByText(en.counter.statusNeedsAdmin)).toBeInTheDocument();
    expect(en.detail.needsAdmin).not.toMatch(/latest|last/i);
  });

  it('shows a message when the entry is not on this device', async () => {
    const { db } = await makeEntry();
    renderApp('/entry/no-such-id', { db });
    expect(await screen.findByText(en.entry.notFound)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.detail.void })).toBeNull();
  });

  it('void needs a reason, queues one void, nudges, returns to Today and keeps the row struck through', async () => {
    const { db, entry } = await makeEntry();
    const { router } = renderApp(`/entry/${entry.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.detail.void }));
    const dialog = await screen.findByRole('dialog', { name: en.detail.voidTitle });
    expect(within(dialog).getByText(/JH01AB1234, 42 tickets, ₹ 12,600.00/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: en.detail.void });
    const reason = within(dialog).getByLabelText(en.detail.reasonLabel);
    expect(confirm).toBeDisabled();
    type(reason, '   ');
    expect(confirm).toBeDisabled();
    expect(reason).toHaveAttribute('maxlength', '500');
    type(reason, 'Entered twice');
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(async () => expect((await db.entries.get(entry.id))?.isVoided).toBe(true));
    const items = (await db.outbox.toArray()).filter((r) => r.kind === 'entryVoid');
    expect(items).toHaveLength(1);
    expect(JSON.parse(items[0]!.payloadJson)).toMatchObject({ id: entry.id, voidReason: 'Entered twice' });
    expect(nudge).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(pathOf(router)).toBe('/'));
    const row = await screen.findByTestId(`entry-row-${entry.id}`);
    expect(row).toHaveClass('ds-row--void');
    expect(within(row).getByText(en.counter.voidChip)).toBeInTheDocument();
  });

  it('Cancel (or Escape) leaves the entry as it was', async () => {
    const { db, entry } = await makeEntry();
    renderApp(`/entry/${entry.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.detail.void }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.detail.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await db.entries.get(entry.id))?.isVoided).toBe(false);
  });

  it('double tap on Void queues one void', async () => {
    const { db, entry } = await makeEntry();
    const { router } = renderApp(`/entry/${entry.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.detail.void }));
    const dialog = await screen.findByRole('dialog');
    type(within(dialog).getByLabelText(en.detail.reasonLabel), 'Entered twice');
    await doubleClick(within(dialog).getByRole('button', { name: en.detail.void }));
    await waitFor(() => expect(pathOf(router)).toBe('/'));
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryVoid')).toHaveLength(1);
  });

  it('a void after IST midnight shows the closed banner and queues nothing', async () => {
    const { db, entry } = await makeEntry();
    renderApp(`/entry/${entry.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.detail.void }));
    const dialog = await screen.findByRole('dialog');
    type(within(dialog).getByLabelText(en.detail.reasonLabel), 'Entered twice');
    vi.setSystemTime(new Date('2026-12-03T18:31:00Z')); // 00:01 IST, 4 Dec
    fireEvent.click(within(dialog).getByRole('button', { name: en.detail.void }));
    expect(await screen.findByText(en.detail.closed)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: en.detail.void })).toBeNull();
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryVoid')).toHaveLength(0);
    expect(DayLockedError).toBeDefined();
  });

  it('shows a voided entry struck through with its reason and no actions', async () => {
    const { db, env, entry } = await makeEntry();
    await env.entries.voidEntry(entry.id, 'Entered twice', env.officer.id);
    renderApp(`/entry/${entry.id}`, { db });
    expect(await screen.findByText('Entered twice')).toBeInTheDocument();
    expect(screen.getByText(en.detail.voidedChip)).toBeInTheDocument();
    expect(screen.getByText('JH01AB1234')).toHaveClass('app-struck');
    expect(screen.queryByRole('link', { name: en.detail.edit })).toBeNull();
    expect(screen.queryByRole('button', { name: en.detail.void })).toBeNull();
    expect(screen.queryByText(en.detail.closed)).toBeNull();
  });

  it('the back link returns to Today', async () => {
    const { db, entry } = await makeEntry();
    const { router } = renderApp(`/entry/${entry.id}`, { db });
    fireEvent.click(await screen.findByRole('link', { name: en.entry.back }));
    await waitFor(() => expect(pathOf(router)).toBe('/'));
  });
});

describe('Edit entry', () => {
  it('updates the entry, queues one update with only the changed fields, and returns to the detail', async () => {
    const { db, entry } = await makeEntry();
    const { router } = renderApp(`/entry/${entry.id}`, { db });
    fireEvent.click(await screen.findByRole('link', { name: en.detail.edit }));
    await waitFor(() => expect(pathOf(router)).toBe(`/entry/${entry.id}/edit`));
    expect(await screen.findByRole('heading', { name: en.entry.editTitle })).toBeInTheDocument();
    expect(screen.getByLabelText(en.entry.ticketsLabel)).toHaveValue('42');
    expect(screen.getByLabelText(en.entry.amountLabel)).toHaveValue('12600');
    expect(await screen.findByRole('button', { name: /JH01AB1234/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: en.entry.saveNext })).toBeNull();

    type(screen.getByLabelText(en.entry.ticketsLabel), '40');
    fireEvent.click(screen.getByRole('button', { name: en.entry.save }));
    await waitFor(async () => expect((await db.entries.get(entry.id))?.tickets).toBe(40));
    const items = (await db.outbox.toArray()).filter((r) => r.kind === 'entryUpdate');
    expect(items).toHaveLength(1);
    const payload = JSON.parse(items[0]!.payloadJson) as Record<string, unknown>;
    expect(payload).toMatchObject({ op: 'update', id: entry.id, tickets: 40 });
    expect(payload).not.toHaveProperty('amountPaise');
    expect(payload).not.toHaveProperty('busId');
    expect(nudge).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(pathOf(router)).toBe(`/entry/${entry.id}`));
    expect(within(await screen.findByTestId('detail-tickets')).getByText('40')).toBeInTheDocument();
  });

  it('saving with nothing changed queues nothing', async () => {
    const { db, entry } = await makeEntry();
    const { router } = renderApp(`/entry/${entry.id}/edit`, { db });
    await screen.findByRole('heading', { name: en.entry.editTitle });
    fireEvent.click(screen.getByRole('button', { name: en.entry.save }));
    await waitFor(() => expect(pathOf(router)).toBe(`/entry/${entry.id}`));
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryUpdate')).toHaveLength(0);
  });

  it('a typed registration that was not picked from the list cannot be saved', async () => {
    const { db, entry } = await makeEntry();
    renderApp(`/entry/${entry.id}/edit`, { db });
    await screen.findByRole('heading', { name: en.entry.editTitle });
    expect(screen.getByRole('button', { name: en.entry.save })).toBeEnabled();
    type(screen.getByLabelText(en.entry.busLabel), 'JH05C7781');
    expect(screen.getByRole('alert')).toHaveTextContent(en.entry.pickBus);
    expect(screen.getByRole('button', { name: en.entry.save })).toBeDisabled();
  });

  it('saving after IST midnight shows the closed banner, not a generic failure', async () => {
    const { db, entry } = await makeEntry();
    renderApp(`/entry/${entry.id}/edit`, { db });
    await screen.findByRole('heading', { name: en.entry.editTitle });
    vi.setSystemTime(new Date('2026-12-03T18:31:00Z')); // 00:01 IST, 4 Dec
    type(screen.getByLabelText(en.entry.ticketsLabel), '40');
    fireEvent.click(screen.getByRole('button', { name: en.entry.save }));
    const banner = (await screen.findByText(en.entry.dayLocked)).closest('.ds-banner');
    expect(banner).toHaveClass('ds-banner--neutral');
    expect(screen.queryByText(en.entry.saveFailed)).toBeNull();
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryUpdate')).toHaveLength(0);
  });

  it('yesterday\'s or a voided entry cannot be edited: the closed banner replaces the form', async () => {
    const { db, env, entry } = await makeEntry();
    vi.setSystemTime(new Date('2026-12-04T05:00:00Z'));
    const view = renderApp(`/entry/${entry.id}/edit`, { db });
    expect(await screen.findByText(en.entry.dayLocked)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.entry.save })).toBeNull();
    view.unmount();

    vi.setSystemTime(new Date(NOW));
    const e2 = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 1, amountPaise: 100 });
    await env.entries.voidEntry(e2.id, 'x', env.officer.id);
    renderApp(`/entry/${e2.id}/edit`, { db });
    expect(await screen.findByText(en.entry.dayLocked)).toBeInTheDocument();
    await act(async () => {});
  });
});
