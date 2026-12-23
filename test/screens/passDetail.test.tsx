import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { pathOf, renderApp } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
import { passEnv } from '../helpers/passEnv';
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

async function makePass() {
  const db = openTestDb();
  const env = await passEnv(db);
  const pass = await env.passes.create({ vehicleId: env.bus.id, officerId: env.officer.id });
  return { db, env, pass };
}
const voidBtn = () => screen.getByRole('button', { name: en.pass.void });

describe('Pass detail', () => {
  it('shows the pass, its type and fee, and the detail list', async () => {
    const { db, pass } = await makePass();
    renderApp(`/pass/${pass.id}`, { db });
    expect(await screen.findByText('JH02BB2222')).toBeInTheDocument();
    expect(within(screen.getByTestId('pass-detail-type')).getByText('Bus (interstate)')).toBeInTheDocument();
    expect(within(screen.getByTestId('pass-detail-fee')).getByText('₹ 150.00')).toBeInTheDocument();
    expect(screen.getByText('3 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('14:00')).toBeInTheDocument();
    expect(screen.getByText(en.pass.evening)).toBeInTheDocument();
    expect(screen.getByText('Rakesh Kumar')).toBeInTheDocument();
    expect(screen.getByText(en.counter.statusPending)).toBeInTheDocument();
    expect(screen.queryByText(en.pass.feeDiffers)).toBeNull();
    expect(voidBtn()).toBeEnabled();
    expect(screen.queryByRole('link', { name: en.detail.edit })).toBeNull(); // the counter only voids
    expect(screen.queryByText(en.detail.closed)).toBeNull();
  });

  it('a pass without a registration is headed by its type and never says "No number", in the void question too', async () => {
    const db = openTestDb();
    const env = await passEnv(db);
    const pass = await env.passes.createWithoutVehicle({ vehicleTypeId: env.bus.vehicleTypeId, officerId: env.officer.id });
    renderApp(`/pass/${pass.id}`, { db });
    expect(await screen.findAllByText('Bus (interstate)')).toHaveLength(2); // the heading and the type
    expect(screen.queryByText(en.pass.noNumber)).toBeNull();
    fireEvent.click(voidBtn());
    const dialog = await screen.findByRole('dialog', { name: en.pass.voidTitle });
    expect(within(dialog).getByText('Bus (interstate), ₹ 150.00. The pass stays in the list, struck through, and is left out of the totals.')).toBeInTheDocument();
  });

  it('shows the Fee differs flag', async () => {
    const { db, pass } = await makePass();
    await db.passes.update(pass.id, { feeDiffers: true, syncState: 'synced' });
    renderApp(`/pass/${pass.id}`, { db });
    expect(await screen.findByText(en.pass.feeDiffers)).toHaveClass('ds-flag', 'ds-flag--warn');
  });

  it('voids a same-day pass with a reason, queues one void and returns to Pass today', async () => {
    const { db, pass, env } = await makePass();
    const app = renderApp(`/pass/${pass.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.pass.void }));
    const dialog = await screen.findByRole('dialog', { name: en.pass.voidTitle });
    expect(within(dialog).getByText('JH02BB2222, Bus (interstate), ₹ 150.00. The pass stays in the list, struck through, and is left out of the totals.')).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: en.pass.void });
    expect(confirm).toBeDisabled(); // a reason is needed
    fireEvent.change(within(dialog).getByLabelText(en.detail.reasonLabel), { target: { value: '  Wrong vehicle ' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(pathOf(app.router)).toBe('/pass'));
    const row = await db.passes.get(pass.id);
    expect(row).toMatchObject({ isVoided: true, voidReason: 'Wrong vehicle', syncState: 'pending' });
    const voids = (await db.outbox.toArray()).filter((r) => r.kind === 'passVoid');
    expect(voids).toHaveLength(1);
    expect(JSON.parse(voids[0]!.payloadJson)).toMatchObject({ op: 'void', id: pass.id, officerId: env.officer.id, voidReason: 'Wrong vehicle' });
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('a double tap on the void button voids once', async () => {
    const { db, pass } = await makePass();
    renderApp(`/pass/${pass.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.pass.void }));
    const dialog = await screen.findByRole('dialog', { name: en.pass.voidTitle });
    fireEvent.change(within(dialog).getByLabelText(en.detail.reasonLabel), { target: { value: 'Duplicate' } });
    await doubleClick(within(dialog).getByRole('button', { name: en.pass.void }));
    await waitFor(() => expect(db.passes.get(pass.id)).resolves.toMatchObject({ isVoided: true }));
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'passVoid')).toHaveLength(1);
  });

  it('a void that fails says it could not void, and keeps the pass', async () => {
    const { db, pass } = await makePass();
    renderApp(`/pass/${pass.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.pass.void }));
    const dialog = await screen.findByRole('dialog', { name: en.pass.voidTitle });
    fireEvent.change(within(dialog).getByLabelText(en.detail.reasonLabel), { target: { value: 'Duplicate' } });
    vi.spyOn(db.passes, 'update').mockRejectedValue(new Error('disk full'));
    fireEvent.click(within(dialog).getByRole('button', { name: en.pass.void }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not void. Try again.');
    expect((await db.passes.get(pass.id))?.isVoided).toBe(false);
  });

  it('Cancel keeps the pass', async () => {
    const { db, pass } = await makePass();
    renderApp(`/pass/${pass.id}`, { db });
    fireEvent.click(await screen.findByRole('button', { name: en.pass.void }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: en.detail.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await db.passes.get(pass.id))?.isVoided).toBe(false);
  });

  it("yesterday's pass is locked: closed banner, no void", async () => {
    const { db, pass } = await makePass();
    vi.setSystemTime(new Date('2026-12-04T05:00:00Z')); // next day, 10:30 IST
    renderApp(`/pass/${pass.id}`, { db });
    const banner = (await screen.findByText(en.detail.closed)).closest('.ds-banner');
    expect(banner).toHaveClass('ds-banner--neutral');
    expect(screen.queryByRole('button', { name: en.pass.void })).toBeNull();
  });

  it('is still voidable at 23:59 IST on its day and locked at 00:01', async () => {
    const { db, env } = await makePass();
    vi.setSystemTime(new Date('2026-12-03T18:00:00Z')); // 23:30 IST
    const late = await env.passes.create({ vehicleId: env.car.id, officerId: env.officer.id });
    vi.setSystemTime(new Date('2026-12-03T18:29:00Z'));
    const first = renderApp(`/pass/${late.id}`, { db });
    expect(await screen.findByRole('button', { name: en.pass.void })).toBeInTheDocument();
    first.unmount();
    vi.setSystemTime(new Date('2026-12-03T18:31:00Z')); // 00:01 IST, 4 Dec
    renderApp(`/pass/${late.id}`, { db });
    expect(await screen.findByText(en.detail.closed)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.pass.void })).toBeNull();
  });

  it('a voided pass shows its reason and no void button', async () => {
    const { db, pass, env } = await makePass();
    await env.passes.voidPass(pass.id, 'Wrong vehicle', env.officer.id);
    renderApp(`/pass/${pass.id}`, { db });
    expect(await screen.findByText('Wrong vehicle')).toBeInTheDocument();
    expect(screen.getByText(en.counter.statusVoided)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.pass.void })).toBeNull();
  });

  it('a pass refused by the server shows the needs-admin panel', async () => {
    const { db, pass } = await makePass();
    await db.passes.update(pass.id, { syncState: 'needsAdmin' });
    renderApp(`/pass/${pass.id}`, { db });
    const panel = (await screen.findByText(en.pass.needsAdmin)).closest('.ds-banner');
    expect(panel).toHaveClass('ds-banner--danger');
  });

  it('says so when this device has no such pass', async () => {
    const db = openTestDb();
    await passEnv(db);
    renderApp('/pass/nope', { db });
    expect(await screen.findByText(en.pass.notFound)).toBeInTheDocument();
  });
});
