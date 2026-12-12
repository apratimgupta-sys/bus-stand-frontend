import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { resetSyncForTests } from '@/sync/syncScheduler';
import { pathOf, renderApp } from '../helpers/counterEnv';
import { passEnv } from '../helpers/passEnv';
import { openTestDb } from '../helpers/testDb';

const NOW = '2026-12-03T08:30:00Z'; // 14:00 IST, 3 Dec (evening shift)
const MORNING = '2026-12-03T03:00:00Z'; // 08:30 IST

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
});
afterEach(() => {
  resetSyncForTests();
  vi.useRealTimers();
});

const total = (name: 'passes' | 'fees') => screen.getByTestId(`pass-total-${name}`);

describe('Pass today: module switch', () => {
  it('Ticket Entries and Vehicle Pass switch between the two modules', async () => {
    const db = openTestDb();
    await passEnv(db);
    const app = renderApp('/', { db });
    const nav = await screen.findByRole('navigation', { name: en.pass.moduleLabel });
    expect(nav).toHaveClass('ds-seg', 'ds-seg--module');
    const entries = within(nav).getByRole('link', { name: en.pass.tabEntries });
    const pass = within(nav).getByRole('link', { name: en.pass.tabPass });
    expect(entries).toHaveAttribute('aria-current', 'page');
    expect(pass).not.toHaveAttribute('aria-current');
    fireEvent.click(pass);
    expect(await screen.findByRole('link', { name: en.pass.newPass })).toBeInTheDocument();
    expect(pathOf(app.router)).toBe('/pass');
    const nav2 = screen.getByRole('navigation', { name: en.pass.moduleLabel });
    expect(within(nav2).getByRole('link', { name: en.pass.tabPass })).toHaveAttribute('aria-current', 'page');
    expect(within(nav2).getByRole('link', { name: en.pass.tabEntries })).not.toHaveAttribute('aria-current');
    fireEvent.click(within(nav2).getByRole('link', { name: en.pass.tabEntries }));
    expect(await screen.findByRole('link', { name: en.counter.newEntry })).toBeInTheDocument();
    expect(pathOf(app.router)).toBe('/');
  });
});

describe('Pass today', () => {
  it('shows the date, an empty state, zero totals and the New pass button', async () => {
    const db = openTestDb();
    await passEnv(db);
    renderApp('/pass', { db });
    expect(await screen.findByRole('heading', { name: 'Today, 3 Dec' })).toBeInTheDocument();
    expect(await screen.findByText(en.pass.emptyToday)).toBeInTheDocument();
    expect(within(total('passes')).getByText('0')).toBeInTheDocument();
    expect(within(total('fees')).getByText('₹ 0.00')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'On duty: Rakesh Kumar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.pass.newPass })).toHaveAttribute('href', '/pass/new');
  });

  it('goes to Duty when nobody is on duty', async () => {
    const db = openTestDb();
    await passEnv(db, { fees: false });
    await db.kv.clear();
    const app = renderApp('/pass', { db });
    await waitFor(() => expect(pathOf(app.router)).toBe('/duty'));
  });

  it('lists passes newest first with time, type, registration, fee and status', async () => {
    const db = openTestDb();
    const env = await passEnv(db);
    const a = await env.passes.create({ vehicleId: env.car.id, officerId: env.officer.id });
    vi.setSystemTime(new Date('2026-12-03T08:37:00Z'));
    const b = await env.passes.create({ vehicleId: env.bus.id, officerId: env.officer.id });
    await db.passes.update(b.id, { syncState: 'synced' });
    renderApp('/pass', { db });
    const rowB = await screen.findByTestId(`pass-row-${b.id}`);
    const rowA = screen.getByTestId(`pass-row-${a.id}`);
    expect(rowB.compareDocumentPosition(rowA) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(rowB).getByText('14:07')).toBeInTheDocument();
    // The type is the title, the registration the line under it.
    expect(within(rowB).getByText('Bus (interstate)')).toHaveClass('ds-row__title');
    expect(within(rowB).getByText('JH02BB2222')).toHaveClass('ds-row__meta');
    expect(within(rowB).getByText('₹ 150.00')).toBeInTheDocument();
    expect(within(rowB).getByRole('img', { name: en.counter.statusSynced })).toBeInTheDocument();
    expect(within(rowA).getByText('₹ 50.00')).toBeInTheDocument();
    expect(within(rowA).getByRole('img', { name: en.counter.statusPending })).toBeInTheDocument();
    expect(rowA).toHaveAttribute('href', `/pass/${a.id}`);
    expect(within(rowA).queryByText(en.pass.feeDiffers)).toBeNull();
  });

  it('a pass without a registration shows only its type, with no line for the number', async () => {
    const db = openTestDb();
    const env = await passEnv(db);
    const p = await env.passes.createWithoutVehicle({ vehicleTypeId: env.bus.vehicleTypeId, officerId: env.officer.id });
    renderApp('/pass', { db });
    const row = await screen.findByTestId(`pass-row-${p.id}`);
    expect(within(row).getByText(p.vehicleTypeNameSnapshot)).toHaveClass('ds-row__title');
    expect(row.querySelector('.ds-row__meta')).toBeNull();
    expect(within(row).queryByText(en.pass.noNumber)).toBeNull();
  });

  it('marks a pass whose fee differs with the warn flag', async () => {
    const db = openTestDb();
    const env = await passEnv(db);
    const p = await env.passes.create({ vehicleId: env.car.id, officerId: env.officer.id });
    await db.passes.update(p.id, { feeDiffers: true });
    renderApp('/pass', { db });
    const row = await screen.findByTestId(`pass-row-${p.id}`);
    expect(within(row).getByText(en.pass.feeDiffers)).toHaveClass('ds-flag', 'ds-flag--warn');
  });

  it('voided passes are struck through, carry a VOID chip and stay out of the totals', async () => {
    const db = openTestDb();
    const env = await passEnv(db);
    await env.passes.create({ vehicleId: env.car.id, officerId: env.officer.id });
    const v = await env.passes.create({ vehicleId: env.bus.id, officerId: env.officer.id });
    await env.passes.voidPass(v.id, 'Wrong vehicle', env.officer.id);
    renderApp('/pass', { db });
    const row = await screen.findByTestId(`pass-row-${v.id}`);
    expect(row).toHaveClass('ds-row--void');
    expect(within(row).getByText(en.counter.voidChip)).toBeInTheDocument();
    expect(within(total('passes')).getByText('1')).toBeInTheDocument();
    expect(within(total('fees')).getByText('₹ 50.00')).toBeInTheDocument();
  });

  it('totals count and fees, per type and per shift', async () => {
    const db = openTestDb();
    vi.setSystemTime(new Date(MORNING));
    const env = await passEnv(db);
    await env.passes.create({ vehicleId: env.car.id, officerId: env.officer.id }); // morning, 50
    await env.passes.create({ vehicleId: env.bus.id, officerId: env.officer.id }); // morning, 150
    vi.setSystemTime(new Date(NOW));
    await env.passes.create({ vehicleId: env.car.id, officerId: env.officer.id }); // evening, 50
    await env.passes.create({ vehicleId: env.tempo.id, officerId: env.officer.id }); // evening, 20
    renderApp('/pass', { db });
    await screen.findByTestId('pass-total-passes');
    await waitFor(() => expect(within(total('passes')).getByText('4')).toBeInTheDocument());
    expect(within(total('fees')).getByText('₹ 270.00')).toBeInTheDocument();

    const car = screen.getByTestId(`pass-type-vt-car`);
    expect(within(car).getByText('Car')).toBeInTheDocument();
    expect(within(car).getByText('2 passes')).toBeInTheDocument();
    expect(within(car).getByText('₹ 100.00')).toBeInTheDocument();
    const inter = screen.getByTestId('pass-type-vt-bus-inter');
    expect(within(inter).getByText('1 pass')).toBeInTheDocument();
    expect(within(inter).getByText('₹ 150.00')).toBeInTheDocument();
    // fee-list display order: bus before car before tempo
    const rows = screen.getAllByTestId(/^pass-type-/).map((r) => r.getAttribute('data-testid'));
    expect(rows).toEqual(['pass-type-vt-bus-inter', 'pass-type-vt-car', 'pass-type-vt-tempo']);

    const morning = screen.getByTestId('pass-shift-morning');
    expect(within(morning).getByText(en.pass.morning)).toBeInTheDocument();
    expect(within(morning).getByText('2 passes')).toBeInTheDocument();
    expect(within(morning).getByText('₹ 200.00')).toBeInTheDocument();
    const evening = screen.getByTestId('pass-shift-evening');
    expect(within(evening).getByText(en.pass.evening)).toBeInTheDocument();
    expect(within(evening).getByText('2 passes')).toBeInTheDocument();
    expect(within(evening).getByText('₹ 70.00')).toBeInTheDocument();
  });

  it('with no fee history, New pass is disabled and says to sync once', async () => {
    const db = openTestDb();
    await passEnv(db, { fees: false });
    renderApp('/pass', { db });
    expect(await screen.findByText(en.pass.syncFees)).toBeInTheDocument();
    expect(en.pass.syncFees).toBe('Sync once to load the fees');
    expect(screen.queryByRole('link', { name: en.pass.newPass })).toBeNull();
    expect(screen.getByRole('button', { name: en.pass.newPass })).toBeDisabled();
  });
});
