import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { pathOf, renderApp } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
import { holdNavigation } from '../helpers/holdNavigation';
import { VT, seedFeeCache } from '../helpers/feeFixtures';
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

const saveBtn = () => screen.getByRole('button', { name: en.pass.save });
const nextBtn = () => screen.getByRole('button', { name: en.pass.saveNext });
const regField = () => screen.getByLabelText(en.pass.regLabel) as HTMLInputElement;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

async function open(opts: { fees?: boolean } = {}) {
  const db = openTestDb();
  const env = await passEnv(db, opts);
  const app = renderApp('/pass/new', { db });
  await screen.findByRole('heading', { name: en.pass.newTitle });
  return { ...app, db, env };
}
async function pick(typed: string, reg: string) {
  type(regField(), typed);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(reg) }));
  await screen.findByTestId('pass-fee'); // the type and fee are read from the fee list
}

describe('New pass', () => {
  it('shows the officer and time under the title, and the offline helper', async () => {
    await open();
    expect(screen.getByText('Rakesh Kumar · 3 Dec, 14:00')).toBeInTheDocument();
    expect(screen.getByText(en.pass.helper)).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
    expect(nextBtn()).toBeDisabled();
    expect(screen.queryByTestId('pass-type')).toBeNull();
  });

  it('picking a vehicle shows its type and the fee read-only', async () => {
    await open();
    await pick('jh03', 'JH03TT3333');
    expect(within(screen.getByTestId('pass-type')).getByText('Tempo')).toBeInTheDocument();
    expect(within(screen.getByTestId('pass-fee')).getByText('₹ 20.00')).toBeInTheDocument();
    // no field to change either one
    expect(screen.queryByLabelText(en.pass.feeLabel)).toBeNull();
    expect(screen.queryByLabelText(en.pass.typeLabel)).toBeNull();
    expect(screen.getAllByRole('textbox')).toHaveLength(1); // only the registration search
    expect(saveBtn()).toBeEnabled();
  });

  it('the registration is required: typing another number drops the choice', async () => {
    await open();
    await pick('jh03', 'JH03TT3333');
    type(regField(), 'JH03TT33');
    expect(saveBtn()).toBeDisabled();
    expect(screen.queryByTestId('pass-fee')).toBeNull();
    expect(await screen.findByText(en.pass.pickVehicle)).toBeInTheDocument();
  });

  it('saves offline, queues one create at the listed fee, nudges the sync and returns to Pass today', async () => {
    const { db, env, router } = await open();
    await pick('jh01', 'JH01CC1111');
    fireEvent.click(saveBtn());
    await waitFor(() => expect(pathOf(router)).toBe('/pass'));
    const rows = await db.passes.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ vehicleId: env.car.id, feePaise: 5000, vehicleTypeId: VT.car, regNoSnapshot: 'JH01CC1111', shift: 'evening' });
    const items = (await db.outbox.toArray()).filter((r) => r.kind === 'passCreate');
    expect(items).toHaveLength(1);
    expect(nudge).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('JH01CC1111')).toBeInTheDocument();
    expect(within(await screen.findByTestId('pass-total-fees')).getByText('₹ 50.00')).toBeInTheDocument();
  });

  it('a new registration offers Add vehicle; the vehicle is added with a type and comes back selected', async () => {
    const { db } = await open();
    type(regField(), 'JH09ZZ9999');
    expect(await screen.findByText(en.pass.noMatches)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.pass.addVehicleRow }));
    const dialog = await screen.findByRole('dialog', { name: en.pass.addTitle });
    expect(within(dialog).getByLabelText(en.pass.addRegLabel)).toHaveValue('JH09ZZ9999');
    const add = within(dialog).getByRole('button', { name: en.pass.add });
    expect(add).toBeDisabled(); // a type must be picked
    fireEvent.click(await within(dialog).findByRole('radio', { name: 'Goods vehicle' }));
    expect(add).toBeEnabled();
    fireEvent.click(add);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(regField()).toHaveValue('JH09ZZ9999');
    await screen.findByTestId('pass-type');
    expect(within(screen.getByTestId('pass-type')).getByText('Goods vehicle')).toBeInTheDocument();
    await within(screen.getByTestId('pass-fee')).findByText('₹ 50.00');
    const vehicles = (await db.outbox.toArray()).filter((r) => r.kind === 'vehicle');
    expect(vehicles).toHaveLength(4); // the three seeded and the new one
    expect((await db.vehicles.where('regKey').equals('JH09ZZ9999').first())?.vehicleTypeId).toBe(VT.goods);
    expect(nudge).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(saveBtn()).toBeEnabled());
  });

  it('adding a registration that is already in the list offers that vehicle instead', async () => {
    const { db } = await open();
    type(regField(), 'jh 01 cc 1111x'); // not a match
    fireEvent.click(await screen.findByRole('button', { name: en.pass.addVehicleRow }));
    const dialog = await screen.findByRole('dialog', { name: en.pass.addTitle });
    fireEvent.change(within(dialog).getByLabelText(en.pass.addRegLabel), { target: { value: 'jh01-cc-1111' } });
    expect(await within(dialog).findByText('JH01CC1111 is already in the list.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: en.pass.add })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: en.pass.useThat }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(await screen.findByTestId('pass-type')).getByText('Car')).toBeInTheDocument();
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'vehicle')).toHaveLength(3); // the three seeded, none new
  });

  it('Save & next saves, clears the form and stays for the next vehicle', async () => {
    const { db, router } = await open();
    await pick('jh01', 'JH01CC1111');
    fireEvent.click(nextBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    expect(await screen.findByText(en.pass.savedNext)).toBeInTheDocument();
    expect(pathOf(router)).toBe('/pass/new');
    expect(regField()).toHaveValue('');
    expect(screen.queryByTestId('pass-fee')).toBeNull();
    expect(saveBtn()).toBeDisabled();
    await pick('jh03', 'JH03TT3333');
    fireEvent.click(nextBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(2));
  });

  it('a double tap on Save saves once', async () => {
    const { db } = await open();
    await pick('jh01', 'JH01CC1111');
    await doubleClick(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    await act(async () => {});
    expect(await db.passes.count()).toBe(1);
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'passCreate')).toHaveLength(1);
  });

  it('a second tap after Save stored the pass, while the screen is still leaving, saves nothing', async () => {
    const { db, router, container } = await open();
    await pick('jh01', 'JH01CC1111');
    const nav = holdNavigation(router);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(nav.held).toHaveLength(1));
    expect(await db.passes.count()).toBe(1);

    // The form is still on screen: a tap (or Enter) must not store a second pass.
    expect(saveBtn()).toBeDisabled();
    fireEvent.submit(container.querySelector('form')!);
    fireEvent.click(saveBtn());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(await db.passes.count()).toBe(1);
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'passCreate')).toHaveLength(1);

    await nav.release();
    expect(pathOf(router)).toBe('/pass');
  });

  it('a double tap on Save & next saves once', async () => {
    const { db } = await open();
    await pick('jh01', 'JH01CC1111');
    await doubleClick(nextBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    await act(async () => {});
    expect(await db.passes.count()).toBe(1);
  });

  it('with no fee history it says to sync once and cannot save', async () => {
    const { db } = await open({ fees: false });
    expect(await screen.findByText(en.pass.syncFees)).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
    expect(nextBtn()).toBeDisabled();
    expect(await db.passes.count()).toBe(0);
  });

  it('a failed save keeps the form and shows the error', async () => {
    const { db } = await open();
    await pick('jh01', 'JH01CC1111');
    await within(screen.getByTestId('pass-fee')).findByText('₹ 50.00');
    await db.feeHistory.clear(); // the fee list vanished after the page showed the fee
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByText(en.pass.syncFees).closest('[role="alert"]')).not.toBeNull());
    expect(await db.passes.count()).toBe(0);
    expect(regField()).toHaveValue('jh01'); // the form is kept as it was
    expect(screen.getByTestId('pass-type')).toBeInTheDocument();
    // the guard is released: once the fee list is back, Save works
    await seedFeeCache(db);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
  });
});
