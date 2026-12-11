import { screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { resetSyncForTests } from '@/sync/syncScheduler';
import { newAdminServer, renderAdmin, setViewport, useAdminClock } from '../helpers/adminEnv';
import { pathOf, renderApp } from '../helpers/counterEnv';
import type { FakeAdminServer } from '../helpers/fakeAdminServer';
import { passEnv } from '../helpers/passEnv';
import { openTestDb } from '../helpers/testDb';

// Ticket Entries off (the default build): the module is hidden, everything else stays.
vi.mock('@/config/features', () => ({ TICKET_ENTRIES_ENABLED: false, COUNTER_HOME: '/pass' }));

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

let server: FakeAdminServer;
beforeEach(() => {
  useAdminClock();
  setViewport(390);
  server = newAdminServer();
  server.state.ticketsCounted = false;
  msw.use(...server.handlers);
});
afterEach(() => {
  msw.resetHandlers();
  resetSyncForTests();
  vi.useRealTimers();
});

describe('Ticket Entries off: counter', () => {
  it('"/" goes to Vehicle Pass, with no module switch', async () => {
    const db = openTestDb();
    await passEnv(db);
    const app = renderApp('/', { db });
    expect(await screen.findByRole('link', { name: en.pass.newPass })).toBeInTheDocument();
    expect(pathOf(app.router)).toBe('/pass');
    expect(screen.queryByRole('navigation', { name: en.pass.moduleLabel })).toBeNull();
    expect(screen.queryByRole('link', { name: en.pass.tabEntries })).toBeNull();
  });

  it('starting duty lands on Vehicle Pass', async () => {
    const db = openTestDb();
    await passEnv(db);
    await db.kv.clear();
    const app = renderApp('/duty', { db });
    const button = await screen.findByRole('button', { name: /Rakesh Kumar/ });
    button.click();
    await waitFor(() => expect(pathOf(app.router)).toBe('/pass'));
  });

  it.each(['/entry/new', '/entry/abc', '/entry/abc/edit', '/bus/new', '/nowhere'])('%s redirects to /pass', async (path) => {
    const db = openTestDb();
    await passEnv(db);
    const app = renderApp(path, { db });
    await waitFor(() => expect(pathOf(app.router)).toBe('/pass'));
    expect(await screen.findByRole('link', { name: en.pass.newPass })).toBeInTheDocument();
  });

  it('settings goes back to Vehicle Pass', async () => {
    const db = openTestDb();
    await passEnv(db);
    renderApp('/settings', { db });
    const back = await screen.findByRole('link', { name: en.entry.back });
    expect(back).toHaveAttribute('href', '/pass');
  });
});

describe('Ticket Entries off: admin', () => {
  it('the Daily record opens on the passes (date kept), without a module switch', async () => {
    const app = renderAdmin('/admin?date=2026-12-03');
    expect(await screen.findByRole('heading', { name: en.admin.dailyRecord })).toBeInTheDocument();
    expect(pathOf(app.router)).toBe('/admin/passes');
    expect(app.router.state.location.search).toBe('?date=2026-12-03');
    expect(screen.queryByRole('navigation', { name: en.pass.moduleLabel })).toBeNull();
    expect(screen.queryByRole('link', { name: en.pass.tabEntries })).toBeNull();
  });

  it('ticket correction routes redirect to the pass view', async () => {
    const app = renderAdmin('/admin/entry/0193a000-0000-7000-8000-000000000001?date=2026-12-03');
    await waitFor(() => expect(pathOf(app.router)).toBe('/admin/passes'));
  });

  it('Manage has no Buses tab and the buses route lands on Vehicles', async () => {
    const app = renderAdmin('/admin/manage/buses');
    await waitFor(() => expect(pathOf(app.router)).toBe('/admin/manage/vehicles'));
    const tabs = await screen.findByRole('tablist', { name: en.admin.tabs }).catch(() => null);
    const scope = tabs ? within(tabs) : screen;
    expect(scope.queryByText(en.admin.manage.tabBuses)).toBeNull();
    expect(await screen.findByText(en.admin.manage.tabVehicles)).toBeInTheDocument();
  });

  it('the shift cards have no Tickets line and expect the vehicle passes only', async () => {
    renderAdmin('/admin/passes?date=2026-12-03');
    const morning = within(await screen.findByTestId('shift-morning'));
    expect(morning.queryByTestId('shift-tickets')).toBeNull();
    expect(morning.getByTestId('shift-passes')).toHaveTextContent('₹ 50.00');
    expect(morning.getByTestId('shift-expected')).toHaveTextContent('₹ 50.00');
    const evening = within(await screen.findByTestId('shift-evening'));
    expect(evening.getByTestId('shift-expected')).toHaveTextContent('₹ 120.00');
  });
});
