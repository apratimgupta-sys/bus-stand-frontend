import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { pathOf, renderApp } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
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
const cancelBtn = () => screen.getByRole('button', { name: en.pass.cancel });
const regField = () => screen.getByLabelText(en.pass.regLabelOptional) as HTMLInputElement;
const tile = (name: string) => screen.getByRole('radio', { name });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

async function open(opts: { fees?: boolean } = {}) {
  const db = openTestDb();
  const env = await passEnv(db, opts);
  const app = renderApp('/pass/new', { db });
  await screen.findByRole('heading', { name: en.pass.newTitle });
  return { ...app, db, env };
}
/** Picks the type tile and waits for its fee. */
async function chooseType(name: string, fee: string) {
  fireEvent.click(await screen.findByRole('radio', { name }));
  await within(await screen.findByTestId('pass-fee')).findByText(fee);
}
const passRows = (db: Awaited<ReturnType<typeof open>>['db']) => db.passes.toArray();
const kinds = async (db: Awaited<ReturnType<typeof open>>['db'], kind: string) => (await db.outbox.toArray()).filter((r) => r.kind === kind);

describe('New pass: type first', () => {
  it('shows the officer and time, the active type tiles and the offline helper; Save waits for a type and says so', async () => {
    await open();
    expect(screen.getByText('Rakesh Kumar · 3 Dec, 14:00')).toBeInTheDocument();
    expect(screen.getByText(en.pass.helper)).toBeInTheDocument();
    expect(await screen.findAllByRole('radio')).toHaveLength(5);
    for (const n of ['Bus (intrastate)', 'Bus (interstate)', 'Car', 'Goods vehicle', 'Tempo']) expect(tile(n)).not.toBeChecked();
    expect(screen.queryByTestId('pass-fee')).toBeNull();
    // Save stays disabled with a visible reason, which the buttons point to.
    expect(saveBtn()).toBeDisabled();
    const hint = screen.getByText(en.pass.chooseType);
    expect(saveBtn()).toHaveAttribute('aria-describedby', hint.id);
    // A number typed first does not enable Save; choosing the type does, and the hint goes.
    type(regField(), 'JH01CC1111');
    await act(async () => {});
    expect(saveBtn()).toBeDisabled();
    expect(screen.getByText(en.pass.chooseType)).toBeInTheDocument();
    await chooseType('Car', '₹ 50.00');
    expect(saveBtn()).toBeEnabled();
    expect(screen.queryByText(en.pass.chooseType)).toBeNull();
    expect(saveBtn()).not.toHaveAttribute('aria-describedby');
  });

  it('inactive types get no tile', async () => {
    const db = openTestDb();
    await passEnv(db);
    await db.vehicleTypes.update(VT.goods, { isActive: false });
    renderApp('/pass/new', { db });
    await screen.findAllByRole('radio');
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByRole('radio', { name: 'Goods vehicle' })).toBeNull();
  });

  it('choosing a type shows the fee for that type today', async () => {
    await open();
    await chooseType('Tempo', '₹ 20.00');
    expect(tile('Tempo')).toBeChecked();
    await chooseType('Car', '₹ 50.00');
    expect(tile('Tempo')).not.toBeChecked();
    expect(saveBtn()).toBeEnabled();
  });

  it('suggests from 2 characters with each listed type; a tap picks one', async () => {
    await open();
    await chooseType('Tempo', '₹ 20.00');
    type(regField(), 'j');
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /JH01CC1111/ })).toBeNull();
    type(regField(), 'jh0');
    const car = await screen.findByRole('button', { name: /JH01CC1111/ });
    expect(within(car).getByText('Car')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /JH02BB2222/ })).getByText('Bus (interstate)')).toBeInTheDocument();
    fireEvent.click(car);
    expect(regField()).toHaveValue('JH01CC1111');
    expect(screen.queryByRole('button', { name: /JH02BB2222/ })).toBeNull();
    expect(tile('Tempo')).toBeChecked(); // the type is the officer's choice, not the vehicle's
  });

  it('with no exact match it hints that the vehicle will be added; an exact match (even inactive) does not', async () => {
    const { db } = await open();
    type(regField(), 'JH09ZZ9999');
    expect(await screen.findByText(en.pass.newVehicle)).toBeInTheDocument();
    type(regField(), 'jh 01 cc 1111');
    await waitFor(() => expect(screen.queryByText(en.pass.newVehicle)).toBeNull());
    await db.vehicles.where('regKey').equals('JH01CC1111').modify({ isActive: false });
    type(regField(), 'JH09ZZ9999');
    await screen.findByText(en.pass.newVehicle);
    type(regField(), 'JH01CC1111'); // listed but inactive: no suggestion, still an exact match
    await act(async () => {});
    await waitFor(() => expect(screen.queryByText(en.pass.newVehicle)).toBeNull());
    expect(screen.queryByRole('button', { name: /JH01CC1111/ })).toBeNull();
  });

  it('the registration is optional: type then Save stores a pass with no vehicle, no error, and clears for the next', async () => {
    const { db } = await open();
    const vehiclesBefore = await db.vehicles.count();
    const queuedVehiclesBefore = (await kinds(db, 'vehicle')).length;
    await chooseType('Tempo', '₹ 20.00');
    fireEvent.focus(regField());
    fireEvent.blur(regField());
    expect(screen.queryByRole('alert')).toBeNull(); // leaving it empty is fine
    expect(saveBtn()).toBeEnabled();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    const [pass] = await passRows(db);
    expect(pass).toMatchObject({ vehicleId: null, regNoSnapshot: null, vehicleTypeId: VT.tempo, feePaise: 2000 });
    expect(await db.vehicles.count()).toBe(vehiclesBefore);
    expect(await kinds(db, 'vehicle')).toHaveLength(queuedVehiclesBefore);
    expect(await kinds(db, 'passCreate')).toHaveLength(1);
    expect(await screen.findByRole('status')).toHaveTextContent('Pass saved: Tempo · ₹20');
    expect(screen.queryByRole('dialog')).toBeNull(); // no relist question without a number
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('spaces alone count as empty; symbols alone say to check the number', async () => {
    const { db } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), '   ');
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    expect((await passRows(db))[0]?.regNoSnapshot).toBeNull();
    await chooseType('Car', '₹ 50.00');
    type(regField(), '--');
    fireEvent.click(saveBtn());
    expect(await screen.findByText(en.pass.errFormat)).toBeInTheDocument();
    expect(await db.passes.count()).toBe(1);
  });

  it('a bad format blocks Save with "Check the number"; "Use anyway" lets it save; editing the number resets it', async () => {
    const { db } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'ZZ99999');
    fireEvent.blur(regField());
    expect(await screen.findByText(en.pass.errFormat)).toBeInTheDocument();
    fireEvent.click(saveBtn());
    await act(async () => {});
    expect(await db.passes.count()).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: en.pass.useAnyway }));
    expect(screen.queryByText(en.pass.errFormat)).toBeNull();
    type(regField(), 'ZZ99998'); // another number: asked again
    fireEvent.blur(regField());
    expect(await screen.findByText(en.pass.errFormat)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.pass.useAnyway }));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    const rows = await passRows(db);
    expect(rows[0]).toMatchObject({ regNoSnapshot: 'ZZ99998', vehicleTypeId: VT.car, feePaise: 5000 });
  });

  it('a picked listed vehicle skips the format check even when its number is odd; editing the text checks again', async () => {
    const { db, env } = await open();
    const odd = await env.vehicles.add({ regNo: 'JH 01 X', vehicleTypeId: VT.car });
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'jh01x');
    fireEvent.click(await screen.findByRole('button', { name: /^JH.?01.?X/ }));
    fireEvent.blur(regField());
    await act(async () => {});
    expect(screen.queryByText(en.pass.errFormat)).toBeNull();
    type(regField(), 'JH01XY'); // edited: the normal check applies again
    fireEvent.blur(regField());
    expect(await screen.findByText(en.pass.errFormat)).toBeInTheDocument();
    type(regField(), 'JH01X');
    fireEvent.click(await screen.findByRole('button', { name: /^JH.?01.?X/ }));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    const rows = await passRows(db);
    expect(rows[0]).toMatchObject({ vehicleId: odd.id });
    expect(await db.vehicles.count()).toBe(4);
  });

  it('a new number saves the vehicle (canonical form, chosen type) and the pass together, queued in order', async () => {
    const { db } = await open();
    await chooseType('Goods vehicle', '₹ 50.00');
    type(regField(), 'jh 01 ab 123');
    expect(await screen.findByText(en.pass.newVehicle)).toBeInTheDocument();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    expect((await db.vehicles.where('regKey').equals('JH01AB0123').first())?.vehicleTypeId).toBe(VT.goods);
    expect(await passRows(db)).toHaveLength(1);
    expect(await kinds(db, 'passCreate')).toHaveLength(1);
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('the same type saves the pass at that fee without a dialog or a second vehicle', async () => {
    const { db, env } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'jh01cc1111');
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    const rows = await passRows(db);
    expect(rows[0]).toMatchObject({ vehicleId: env.car.id, feePaise: 5000, vehicleTypeId: VT.car, regNoSnapshot: 'JH01CC1111', shift: 'evening' });
    expect(await kinds(db, 'vehicleType')).toHaveLength(0);
    expect(await db.vehicles.count()).toBe(3);
    expect(nudge).toHaveBeenCalledTimes(1);
  });
});

describe('New pass: the listed type differs', () => {
  // Goods vehicle is ₹50 today and Tempo ₹20: each button says what that answer charges.
  const CHANGE = 'Change to Goods vehicle · ₹50';
  const KEEP = 'Keep Tempo · ₹20';
  async function toDialog() {
    const ctx = await open();
    await chooseType('Goods vehicle', '₹ 50.00');
    type(regField(), 'JH03TT3333'); // listed as Tempo, fee 20
    fireEvent.click(saveBtn());
    const dialog = await screen.findByRole('dialog', { name: 'Listed as Tempo' });
    return { ...ctx, dialog };
  }

  it('asks with the exact copy, each button with its fee, and saves nothing yet', async () => {
    const { db, dialog } = await toDialog();
    expect(within(dialog).getByText('JH03TT3333 is listed as Tempo. Change it to Goods vehicle?')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: CHANGE })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: KEEP })).toBeInTheDocument();
    expect(await db.passes.count()).toBe(0);
  });

  it('Change relists the vehicle and charges the chosen type and fee', async () => {
    const { db, env, router, dialog } = await toDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: CHANGE }));
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    expect(pathOf(router)).toBe('/pass/new');
    expect(await screen.findByRole('status')).toHaveTextContent('Pass saved: Goods vehicle · ₹50');
    const rows = await passRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ vehicleId: env.tempo.id, vehicleTypeId: VT.goods, feePaise: 5000 });
    expect((await db.vehicles.get(env.tempo.id))?.vehicleTypeId).toBe(VT.goods);
    expect(await kinds(db, 'vehicleType')).toHaveLength(1);
  });

  it('Keep charges the listed type and fee, says so in the toast, and leaves the vehicle alone', async () => {
    const { db, env, dialog } = await toDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: KEEP }));
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    expect(regField()).toHaveValue('');
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    // The officer chose Goods vehicle (₹50) but kept Tempo: the amount to collect is ₹20.
    expect(await screen.findByRole('status')).toHaveTextContent('Pass saved: Tempo · ₹20');
    const rows = await passRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ vehicleId: env.tempo.id, vehicleTypeId: VT.tempo, feePaise: 2000 });
    expect((await db.vehicles.get(env.tempo.id))?.vehicleTypeId).toBe(VT.tempo);
    expect(await kinds(db, 'vehicleType')).toHaveLength(0);
  });

  it('closing the dialog (Escape) saves nothing and keeps the form', async () => {
    const { db, dialog } = await toDialog();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await db.passes.count()).toBe(0);
    expect(regField()).toHaveValue('JH03TT3333');
    expect(tile('Goods vehicle')).toBeChecked();
    expect(saveBtn()).toBeEnabled();
  });

  it('a double tap on Change saves one pass', async () => {
    const { db, dialog } = await toDialog();
    await doubleClick(within(dialog).getByRole('button', { name: CHANGE }));
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    await act(async () => {});
    expect(await db.passes.count()).toBe(1);
    expect(await kinds(db, 'passCreate')).toHaveLength(1);
  });

  it('a double tap on Keep saves one pass', async () => {
    const { db, dialog } = await toDialog();
    await doubleClick(within(dialog).getByRole('button', { name: KEEP }));
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    await act(async () => {});
    expect(await db.passes.count()).toBe(1);
  });
});

describe('New pass: saving', () => {
  it('Save saves, stays, clears the type and the registration, shows the toast and puts focus on the type tiles', async () => {
    const { db, router } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH01CC1111');
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    expect(await screen.findByRole('status')).toHaveTextContent('Pass saved: Car · ₹50');
    expect(pathOf(router)).toBe('/pass/new');
    expect(regField()).toHaveValue('');
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    expect(screen.queryByTestId('pass-fee')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveBtn()).toBeDisabled();
    expect(screen.getByText(en.pass.chooseType)).toBeInTheDocument(); // the next pass needs a type again
    expect(screen.getAllByRole('radio')).toContain(document.activeElement);
    await chooseType('Tempo', '₹ 20.00');
    type(regField(), 'JH03TT3333');
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(2));
    expect(await screen.findByRole('status')).toHaveTextContent('Pass saved: Tempo · ₹20'); // replaces the first
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('a double tap on Save saves once', async () => {
    const { db } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH01CC1111');
    await doubleClick(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    await act(async () => {});
    expect(await db.passes.count()).toBe(1);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(await kinds(db, 'passCreate')).toHaveLength(1);
  });

  it('a double tap on Save with a new number saves one vehicle and one pass', async () => {
    const { db } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH09ZZ9999');
    await screen.findByText(en.pass.newVehicle);
    await doubleClick(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
    await act(async () => {});
    expect(await db.passes.count()).toBe(1);
    expect(await db.vehicles.count()).toBe(4);
  });

  it('Cancel goes back to the pass list and saves nothing', async () => {
    const { db, router } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH01CC1111');
    fireEvent.click(cancelBtn());
    await waitFor(() => expect(pathOf(router)).toBe('/pass'));
    expect(await db.passes.count()).toBe(0);
    expect(cancelBtn).toThrow();
  });

  it('Cancel is a plain button and is disabled while a save is in flight', async () => {
    await open();
    expect(cancelBtn()).toHaveAttribute('type', 'button');
    expect(cancelBtn()).toBeEnabled();
    expect(saveBtn()).toHaveAttribute('type', 'submit');
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH01CC1111');
    fireEvent.click(saveBtn());
    expect(cancelBtn()).toBeDisabled();
    await waitFor(() => expect(cancelBtn()).toBeEnabled());
  });

  it('the toast shows type and fee, and goes after four seconds', async () => {
    await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH01CC1111');
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(NOW) });
    fireEvent.click(saveBtn());
    // the save itself runs on real IndexedDB: let it finish, with timers advancing by hand
    let toast: HTMLElement | null = null;
    for (let i = 0; i < 200 && !toast; i++) {
      await act(async () => {
        await new Promise((r) => setImmediate(r));
      });
      toast = screen.queryByRole('status');
    }
    expect(toast).toHaveTextContent('Pass saved: Car · ₹50');
    expect(toast).toHaveAttribute('aria-live', 'polite');
    await act(async () => {
      vi.advanceTimersByTime(3900);
    });
    expect(screen.getByRole('status')).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('the toast can be dismissed with its close button', async () => {
    await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH01CC1111');
    fireEvent.click(saveBtn());
    expect(await screen.findByRole('status')).toHaveTextContent('Pass saved: Car · ₹50');
    fireEvent.click(screen.getByRole('button', { name: en.pass.toastDismiss }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('with no fee history it says to sync once and cannot save', async () => {
    const { db } = await open({ fees: false });
    expect(await screen.findByText(en.pass.syncFees)).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
    expect(await db.passes.count()).toBe(0);
  });

  it('a failed save keeps the form and shows the error; the guard is released', async () => {
    const { db } = await open();
    await chooseType('Car', '₹ 50.00');
    type(regField(), 'JH01CC1111');
    await db.feeHistory.clear(); // the fee list vanished after the page showed the fee
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByText(en.pass.syncFees).closest('[role="alert"]')).not.toBeNull());
    expect(await db.passes.count()).toBe(0);
    expect(regField()).toHaveValue('JH01CC1111');
    expect(tile('Car')).toBeChecked();
    await seedFeeCache(db);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(db.passes.count()).resolves.toBe(1));
  });
});
