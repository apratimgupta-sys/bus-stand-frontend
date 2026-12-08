import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { SERVER_CLOCK_OFFSET_KEY } from '@/db/kvKeys';
import { usePersistenceStore } from '@/pwa/storage';
import { useSessionStore } from '@/state/session';
import { createSyncScheduler, resetSyncForTests, syncScheduler, useSyncStatus } from '@/sync/syncScheduler';
import { counterEnv, fakeAuth, pathOf, renderApp } from '../helpers/counterEnv';
import { openTestDb } from '../helpers/testDb';

const nudge = vi.spyOn(syncScheduler, 'nudge');
const NOW = '2026-12-03T08:30:00Z'; // 14:00 IST, 3 Dec

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  nudge.mockClear();
});
afterEach(() => {
  resetSyncForTests();
  vi.useRealTimers();
});

/** A scheduler over a fake engine: one run copies the outbox count and the stored clock offset into the status store. */
async function runSync(db: ReturnType<typeof openTestDb>) {
  const scheduler = createSyncScheduler({
    engine: { runOnce: async () => ({ kind: 'done', pushed: 0, merged: 0, rejected: 0, pulled: 0 }) },
    db,
  });
  await act(async () => {
    await scheduler.runNow('nudge');
  });
}

const total = (name: 'entries' | 'tickets' | 'collected') => screen.getByTestId(`total-${name}`);
const setup = async (opts: Parameters<typeof renderApp>[1] = {}) => {
  const db = openTestDb();
  const env = await counterEnv(db);
  const app = renderApp('/', { ...opts, db });
  return { ...app, env };
};

describe('Today screen', () => {
  it('shows the date, an empty state and zero totals before any entry', async () => {
    await setup();
    expect(await screen.findByRole('heading', { name: 'Today, 3 Dec' })).toBeInTheDocument();
    expect(await screen.findByText(en.counter.emptyToday)).toBeInTheDocument();
    expect(within(total('entries')).getByText('0')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'On duty: Rakesh Kumar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.counter.newEntry })).toHaveAttribute('href', '/entry/new');
  });

  it('shows Morning and Evening totals (entries and amount), voided entries left out', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    vi.setSystemTime(new Date('2026-12-03T03:00:00Z')); // 08:30 IST, morning
    await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 10, amountPaise: 300000 });
    vi.setSystemTime(new Date('2026-12-03T07:29:59Z')); // 12:59:59 IST, still morning
    await env.entries.create({ busId: env.intra.id, officerId: env.officer.id, tickets: 2, amountPaise: 50050 });
    vi.setSystemTime(new Date('2026-12-03T07:30:00Z')); // 13:00 IST, evening
    await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 5, amountPaise: 150000 });
    const voided = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 9, amountPaise: 999900 });
    await env.entries.voidEntry(voided.id, 'Entered twice', env.officer.id);
    vi.setSystemTime(new Date(NOW));
    renderApp('/', { db });

    const morning = await screen.findByTestId('entry-shift-morning');
    expect(within(morning).getByText(en.pass.morning)).toBeInTheDocument();
    expect(within(morning).getByText('2 entries')).toBeInTheDocument();
    expect(within(morning).getByText('₹ 3,500.50')).toBeInTheDocument();
    const evening = screen.getByTestId('entry-shift-evening');
    expect(within(evening).getByText(en.pass.evening)).toBeInTheDocument();
    expect(within(evening).getByText('1 entry')).toBeInTheDocument();
    expect(within(evening).getByText('₹ 1,500.00')).toBeInTheDocument();
  });

  it('shows both shifts at zero before any entry', async () => {
    await setup();
    const morning = await screen.findByTestId('entry-shift-morning');
    expect(within(morning).getByText('0 entries')).toBeInTheDocument();
    expect(within(morning).getByText('₹ 0.00')).toBeInTheDocument();
    expect(within(screen.getByTestId('entry-shift-evening')).getByText('0 entries')).toBeInTheDocument();
  });

  it('lists entries newest first with time, type, tickets, amount and status', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    const a = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 42, amountPaise: 1260000 });
    vi.setSystemTime(new Date('2026-12-03T08:37:00Z'));
    const b = await env.entries.create({ busId: env.intra.id, officerId: env.officer.id, tickets: 1, amountPaise: 270000 });
    await db.entries.update(b.id, { syncState: 'synced' });
    renderApp('/', { db });
    const rowB = await screen.findByTestId(`entry-row-${b.id}`);
    const rowA = screen.getByTestId(`entry-row-${a.id}`);
    expect(rowB.compareDocumentPosition(rowA) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // newest first
    expect(within(rowB).getByText('14:07')).toBeInTheDocument();
    expect(within(rowB).getByText('JH05C7781')).toBeInTheDocument();
    expect(within(rowB).getByText('Intrastate · 1 ticket')).toBeInTheDocument();
    expect(within(rowB).getByText('₹ 2,700.00')).toBeInTheDocument();
    expect(within(rowB).getByRole('img', { name: en.counter.statusSynced })).toBeInTheDocument();
    expect(within(rowA).getByText('14:00')).toBeInTheDocument();
    expect(within(rowA).getByText('Interstate · 42 tickets')).toBeInTheDocument();
    expect(within(rowA).getByRole('img', { name: en.counter.statusPending })).toBeInTheDocument();
    expect(within(total('entries')).getByText('2')).toBeInTheDocument();
    expect(within(total('tickets')).getByText('43')).toBeInTheDocument();
    expect(within(total('collected')).getByText('₹ 15,300.00')).toBeInTheDocument();
    expect(screen.getByText(en.counter.legend.replace(/\s+/g, ' '))).toBeInTheDocument();
    expect(rowA).toHaveAttribute('href', `/entry/${a.id}`);
  });

  it('needsAdmin_entry_shows_marker', async () => {
    const { db, env } = await (async () => {
      const db = openTestDb();
      return { db, env: await counterEnv(db) };
    })();
    const e = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 5, amountPaise: 50000 });
    await db.entries.update(e.id, { syncState: 'needsAdmin' });
    renderApp('/', { db });
    const row = await screen.findByTestId(`entry-row-${e.id}`);
    expect(within(row).getByRole('img', { name: en.counter.statusNeedsAdmin })).toBeInTheDocument();
  });

  it('voided entries are struck through, carry a VOID chip and stay out of the totals', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    const keep = await env.entries.create({ busId: env.intra.id, officerId: env.officer.id, tickets: 2, amountPaise: 30000 });
    const e = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 5, amountPaise: 50000 });
    await env.entries.voidEntry(e.id, 'Entered twice', env.officer.id);
    renderApp('/', { db });
    const row = await screen.findByTestId(`entry-row-${e.id}`);
    expect(row).toHaveClass('ds-row--void');
    expect(within(row).getByText(en.counter.voidChip)).toBeInTheDocument();
    expect(screen.getByTestId(`entry-row-${keep.id}`)).not.toHaveClass('ds-row--void');
    expect(within(total('entries')).getByText('1')).toBeInTheDocument();
    expect(within(total('tickets')).getByText('2')).toBeInTheDocument();
    expect(within(total('collected')).getByText('₹ 300.00')).toBeInTheDocument();
  });

  it('by_bus_tab_shows_grouped_sums, selected with ?view=bus', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    const mk = (busId: string, tickets: number, amountPaise: number) =>
      env.entries.create({ busId, officerId: env.officer.id, tickets, amountPaise });
    await mk(env.inter.id, 40, 1200000);
    await mk(env.inter.id, 2, 60000);
    await mk(env.intra.id, 18, 270000);
    const { router } = renderApp('/', { db });
    await screen.findByText('JH05C7781');
    expect(screen.getByRole('tab', { name: en.counter.tabEntries })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: en.counter.tabByBus }));
    expect(router.state.location.search).toBe('?view=bus');
    expect(screen.getByRole('tab', { name: en.counter.tabByBus })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: en.counter.tabEntries })).toHaveAttribute('aria-selected', 'false');
    const inter = await screen.findByTestId('bybus-summary-interstate');
    expect(within(inter).getByText('₹ 12,600.00')).toBeInTheDocument();
    expect(within(inter).getByText('1 bus · 42 tickets')).toBeInTheDocument();
    const intra = screen.getByTestId('bybus-summary-intrastate');
    expect(within(intra).getByText('₹ 2,700.00')).toBeInTheDocument();
    expect(within(intra).getByText('1 bus · 18 tickets')).toBeInTheDocument();
    const row = screen.getByTestId('bybus-row-JH01AB1234');
    expect(within(row).getByText('2')).toBeInTheDocument(); // trips
    expect(within(row).getByText('42')).toBeInTheDocument(); // tickets
    expect(within(row).getByText('₹ 12,600.00')).toBeInTheDocument();
    expect(within(row).getByText(en.counter.interstate)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: en.counter.tabEntries }));
    expect(router.state.location.search).toBe('');
    expect(await screen.findByTestId('total-entries')).toBeInTheDocument();
  });

  it('opens straight on By bus for /?view=bus', async () => {
    const db = openTestDb();
    await counterEnv(db);
    renderApp('/?view=bus', { db });
    expect(await screen.findByRole('tab', { name: en.counter.tabByBus })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText(en.counter.noBusesYet)).toBeInTheDocument();
  });

  it('refreshes after a sync run completes', async () => {
    const { db, env } = await setup();
    await screen.findByText(en.counter.emptyToday);
    await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 3, amountPaise: 30000 }); // what a pull would add
    await runSync(db);
    await waitFor(() => expect(within(total('entries')).getByText('1')).toBeInTheDocument());
  });

  it('follows an entry row to its page', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    const e = await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 3, amountPaise: 30000 });
    const { router } = renderApp('/', { db });
    fireEvent.click(await screen.findByTestId(`entry-row-${e.id}`));
    await waitFor(() => expect(pathOf(router)).toBe(`/entry/${e.id}`));
  });

  it('the New entry button opens the form', async () => {
    const { router } = await setup();
    fireEvent.click(await screen.findByRole('link', { name: en.counter.newEntry }));
    await waitFor(() => expect(pathOf(router)).toBe('/entry/new'));
  });
});

describe('sync badge, banners', () => {
  it('shows "3 waiting" with 3 outbox items', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    await db.outbox.clear();
    for (let i = 0; i < 3; i++) {
      await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 1 + i, amountPaise: 1000 });
    }
    renderApp('/', { db });
    await screen.findByText('All synced');
    await runSync(db);
    const badge = await screen.findByRole('button', { name: '3 waiting' });
    expect(badge).toHaveClass('ds-badge--wait');
  });

  it.each([
    ['all synced', { state: 'idle', pendingCount: 0 }, 'All synced', 'ds-badge--ok'],
    ['waiting', { state: 'idle', pendingCount: 2 }, '2 waiting', 'ds-badge--wait'],
    ['offline', { state: 'offline', pendingCount: 2 }, 'Offline · 2 waiting', 'ds-badge--offline'],
    ['expired', { state: 'error', pendingCount: 1, errorCode: 'EXPIRED' }, 'Sign in again to upload', 'ds-badge--stopped'],
    ['blocked', { state: 'error', pendingCount: 1, errorCode: 'HTTP_403', blocked: true }, 'Upload stopped — call admin (HTTP_403) · 1 waiting', 'ds-badge--stopped'],
    ['retrying', { state: 'error', pendingCount: 1, errorCode: 'HTTP_503' }, 'Upload problem — will retry · 1 waiting', 'ds-badge--wait'],
  ] as const)('badge for %s', async (_n, status, label, cls) => {
    await setup();
    await screen.findByText('All synced');
    act(() => useSyncStatus.setState(status));
    const badge = await screen.findByRole('button', { name: label });
    expect(badge).toHaveClass(cls);
    fireEvent.click(badge);
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('ClockBanner appears when the clock is more than 5 minutes off, and goes when it is not', async () => {
    const { db } = await setup();
    await screen.findByText('All synced');
    expect(screen.queryByText(en.counter.phoneDateWrong)).toBeNull();

    await db.kv.put({ key: SERVER_CLOCK_OFFSET_KEY, value: String(4 * 60_000) });
    await runSync(db);
    expect(screen.queryByText(en.counter.phoneDateWrong)).toBeNull();

    await db.kv.put({ key: SERVER_CLOCK_OFFSET_KEY, value: String(12 * 60_000) });
    await runSync(db);
    const banner = await screen.findByText(en.counter.phoneDateWrong);
    expect(banner.closest('.ds-banner')).toHaveClass('ds-banner--warn');
    expect(useSyncStatus.getState().clockOffsetMs).toBe(12 * 60_000);

    await db.kv.put({ key: SERVER_CLOCK_OFFSET_KEY, value: String(-12 * 60_000) });
    await runSync(db);
    expect(screen.getByText(en.counter.phoneDateWrong)).toBeInTheDocument();

    await db.kv.put({ key: SERVER_CLOCK_OFFSET_KEY, value: '0' });
    await runSync(db);
    await waitFor(() => expect(screen.queryByText(en.counter.phoneDateWrong)).toBeNull());
  });

  it('StorageBanner shows only when the browser refused persistent storage', async () => {
    await setup();
    await screen.findByText('All synced');
    expect(screen.queryByText(en.storage.denied)).toBeNull();
    act(() => usePersistenceStore.setState({ status: 'granted' }));
    expect(screen.queryByText(en.storage.denied)).toBeNull();
    act(() => usePersistenceStore.setState({ status: 'denied' }));
    const banner = screen.getByText('This browser may clear saved entries. Install the app or allow storage to keep them safe.');
    expect(banner.closest('.ds-banner')).toHaveClass('ds-banner--warn');
  });
});

describe('day rollover', () => {
  // With setTimeout faked, Testing Library's findBy/waitFor cannot run (its own drain step waits on a real
  // timer), so this test lets IndexedDB and React settle by hand: setImmediate is not faked.
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 10; i++) {
        await vi.advanceTimersByTimeAsync(0);
        await new Promise<void>((r) => setImmediate(r));
      }
    });
  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
    await settle();
  };

  it('today rolls over at IST midnight', async () => {
    vi.setSystemTime(new Date('2026-12-03T18:29:50Z')); // 23:59:50 IST
    const db = openTestDb();
    const env = await counterEnv(db);
    await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 7, amountPaise: 70000 });
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date('2026-12-03T18:29:50Z') });
    renderApp('/', { db });
    await settle();
    expect(screen.getByRole('heading', { name: 'Today, 3 Dec' })).toBeInTheDocument();
    expect(screen.getByText('JH01AB1234')).toBeInTheDocument();
    expect(within(total('entries')).getByText('1')).toBeInTheDocument();

    await advance(15_000); // 00:00:05 IST
    expect(screen.getByRole('heading', { name: 'Today, 4 Dec' })).toBeInTheDocument();
    expect(screen.getByText(en.counter.emptyToday)).toBeInTheDocument();
    expect(within(total('entries')).getByText('0')).toBeInTheDocument();

    await advance(24 * 3600_000); // and again the following midnight
    expect(screen.getByRole('heading', { name: 'Today, 5 Dec' })).toBeInTheDocument();
  });

  it('shows the new day when the page becomes visible again', async () => {
    await setup();
    await screen.findByRole('heading', { name: 'Today, 3 Dec' });
    vi.setSystemTime(new Date('2026-12-04T03:00:00Z'));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByRole('heading', { name: 'Today, 4 Dec' })).toBeInTheDocument();
  });
});

describe('sign out from Today', () => {
  it('signs out at once when nothing waits', async () => {
    const auth = fakeAuth();
    const { db } = await setup({ auth });
    await db.outbox.clear();
    fireEvent.click(await screen.findByRole('button', { name: en.counter.signOut }));
    await waitFor(() => expect(useSessionStore.getState().state).toBe('signedOut'));
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('warns when entries are waiting, then signs out with the outbox intact', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 1, amountPaise: 100 });
    const pending = await db.outbox.count();
    const auth = fakeAuth();
    const { router } = renderApp('/', { db, auth });
    fireEvent.click(await screen.findByRole('button', { name: en.counter.signOut }));
    const dialog = await screen.findByRole('dialog', { name: en.duty.signOutTitle });
    expect(dialog).toHaveTextContent(`${pending} entries are not uploaded yet. They stay on this device and upload after the next counter sign-in.`);
    expect(auth.logout).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: en.duty.signOut }));
    await waitFor(() => expect(useSessionStore.getState().state).toBe('signedOut'));
    expect(await db.outbox.count()).toBe(pending);
    await waitFor(() => expect(pathOf(router)).toBe('/login'));
  });
});

describe('accessibility', () => {
  it('every button, link and tab on Today has an accessible name', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    await env.entries.create({ busId: env.inter.id, officerId: env.officer.id, tickets: 1, amountPaise: 100 });
    renderApp('/', { db });
    await screen.findByText('JH01AB1234');
    for (const el of [...screen.getAllByRole('button'), ...screen.getAllByRole('link'), ...screen.getAllByRole('tab')]) {
      expect(el).toHaveAccessibleName();
    }
  });
});
