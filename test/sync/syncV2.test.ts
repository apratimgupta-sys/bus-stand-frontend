import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createAuthRepo } from '@/api/authRepo';
import { BusType } from '@/core/busType';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import type { Pass } from '@/db/schema';
import { createBusRepo } from '@/repos/busRepo';
import { createEntryRepo } from '@/repos/entryRepo';
import { createFeeRepo } from '@/repos/feeRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { createPassRepo } from '@/repos/passRepo';
import { createVehicleRepo } from '@/repos/vehicleRepo';
import { useSessionStore } from '@/state/session';
import { createOutbox } from '@/sync/outbox';
import { applyPushResults, buildPushRequest, createSyncEngine, ingestPull } from '@/sync/syncEngine';
import type { PullFeeRow, PullResponse, PullVehicle, ServerEntry, ServerPass } from '@/sync/types';
import { VT, seedFees, seedTypes } from '../helpers/feeFixtures';
import { BASE, createFakeSyncServer } from '../helpers/fakeSyncServer';
import { fakeClock, openTestDb, pending } from '../helpers/testDb';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());
afterEach(() => msw.resetHandlers());

// 2026-12-08 10:00 IST
const NOW = '2026-12-08T04:30:00Z';
const TODAY = '2026-12-08';
const YESTERDAY = '2026-12-07';

/** The fee list as the server sends it (createdAt with a +00:00 offset). */
const wireFees = (): PullFeeRow[] =>
  seedFees.map((f) => ({ ...f, createdAt: f.createdAt.replace('.000Z', '+00:00') }));

async function setup(startIso = NOW, businessDate = TODAY) {
  const db = openTestDb();
  const clock = fakeClock(startIso);
  useSessionStore.setState({ state: 'signedOut', ready: true });
  const fake = createFakeSyncServer({ businessDate });
  fake.state.v2 = true;
  fake.state.vehicleTypes = seedTypes.map((t) => ({ ...t }));
  fake.state.feeHistory = wireFees();
  msw.use(...fake.handlers);
  const auth = createAuthRepo(db, { baseUrl: BASE });
  await auth.login('counter', 'right');
  const engine = createSyncEngine({ db, api: auth.api, deviceId: auth.deviceId, now: clock.now, isOnline: async () => true });
  return {
    db,
    clock,
    fake,
    engine,
    buses: createBusRepo(db, clock.now),
    officers: createOfficerRepo(db, clock.now),
    entries: createEntryRepo(db, clock.now),
    vehicles: createVehicleRepo(db, clock.now),
    passes: createPassRepo(db, clock.now),
    fees: createFeeRepo(db),
    outbox: createOutbox(db, clock.now),
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;
const rows = (c: Ctx) => pending(c.db);
const payloadsOf = async (c: Ctx) => (await rows(c)).map((r) => ({ kind: r.kind, p: JSON.parse(r.payloadJson) as Record<string, unknown> }));
const kvValue = async (c: Ctx, key: string) => (await c.db.kv.get(key))?.value;

/** Officer, and the fee list loaded from the server; outbox empty. */
async function ready(c: Ctx) {
  await c.officers.add('Rakesh Kumar');
  await c.engine.runOnce();
  expect(await rows(c)).toEqual([]);
  return { off: (await c.db.officers.toArray())[0]! };
}

const sPass = (over: Partial<ServerPass> & { id: string }): ServerPass => ({
  vehicleId: 'v1',
  regNoSnapshot: 'JH01CD5678',
  vehicleTypeId: VT.car,
  vehicleTypeNameSnapshot: 'Car',
  feePaise: 5000,
  feeDiffers: false,
  officerId: 'o1',
  officerNameSnapshot: 'Rakesh Kumar',
  businessDate: TODAY,
  shift: 'morning',
  deviceCreatedAt: '2026-12-08T04:00:00+00:00',
  isVoided: false,
  voidReason: null,
  updatedAt: '2026-12-08T04:00:05+00:00',
  ...over,
});
const sEntry = (over: Partial<ServerEntry> & { id: string }): ServerEntry => ({
  busId: 'b1',
  officerId: 'o1',
  regNoSnapshot: 'JH01AB1234',
  busTypeSnapshot: 2,
  officerNameSnapshot: 'Rakesh Kumar',
  tickets: 1,
  amountPaise: 100,
  businessDate: TODAY,
  deviceCreatedAt: '2026-12-08T04:00:00+00:00',
  isVoided: false,
  voidReason: null,
  ...over,
});
const pull = (over: Partial<PullResponse>): PullResponse => ({
  serverTime: '2026-12-08T04:30:00+00:00',
  businessDate: TODAY,
  buses: [],
  officers: [],
  entries: [],
  ...over,
});

// ---------------------------------------------------------------------------------------------

describe('push v2', () => {
  it('a push with only v1 items has exactly the v1 members', async () => {
    const c = await setup();
    const off = await c.officers.add('Rakesh Kumar');
    const bus = await c.buses.add('JH01AB1234', BusType.Interstate);
    await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });

    const { body } = buildPushRequest(await rows(c), 'dev-1');

    expect(Object.keys(body)).toEqual(['deviceId', 'officers', 'buses', 'entries']);
  });

  it('vehicles and passes go after the v1 arrays, each in outbox order', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v1 = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p1 = await c.passes.create({ vehicleId: v1.id, officerId: off.id });
    const bus = await c.buses.add('JH01AB1234', BusType.Interstate);
    const v2 = await c.vehicles.add({ regNo: 'BR06AB1111', vehicleTypeId: VT.tempo });
    await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    const p2 = await c.passes.create({ vehicleId: v2.id, officerId: off.id });
    await c.passes.voidPass(p1.id, 'Wrong vehicle', off.id);

    const { body, order } = buildPushRequest(await rows(c), 'dev-1');

    expect(Object.keys(body)).toEqual(['deviceId', 'officers', 'buses', 'entries', 'vehicles', 'passes']);
    expect(body.vehicles!.map((v) => (v as { id: string }).id)).toEqual([v1.id, v2.id]);
    expect(body.passes!.map((p) => [(p as { op: string }).op, (p as { id: string }).id])).toEqual([
      ['create', p1.id],
      ['create', p2.id],
      ['void', p1.id],
    ]);
    expect(order.map((r) => r.kind)).toEqual(['bus', 'entryCreate', 'vehicle', 'vehicle', 'passCreate', 'passCreate', 'passVoid']);
  });

  it('the 200-item chunk counts all five arrays together', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const bus = await c.buses.add('JH01AB1234', BusType.Interstate);
    for (let i = 0; i < 120; i++) {
      const v = await c.vehicles.add({ regNo: `JH01CD${String(i).padStart(4, '0')}`, vehicleTypeId: VT.car });
      await c.passes.create({ vehicleId: v.id, officerId: off.id });
      await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    }
    const pushesBefore = c.fake.state.pushes.length;

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'done', pushed: 361, rejected: 0 });
    const sizes = c.fake.state.pushes
      .slice(pushesBefore)
      .map((p) => p.officers.length + p.buses.length + p.entries.length + (p.vehicles?.length ?? 0) + (p.passes?.length ?? 0));
    expect(sizes).toEqual([200, 161]);
    expect(c.fake.state.passes.size).toBe(120);
    expect(await c.db.passes.where('syncState').equals('synced').count()).toBe(120);
  });

  it('end to end: a vehicle and its pass are pushed, synced, and come back from the pull', async () => {
    const c = await setup();
    const { off } = await ready(c);
    expect(await c.fees.currentFee(VT.car, TODAY)).toBe(5000);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'done', pushed: 2, merged: 0, rejected: 0 });
    expect(await rows(c)).toEqual([]);
    expect(c.fake.state.passes.get(p.id)).toMatchObject({ feePaise: 5000, feeDiffers: false, shift: 'morning', businessDate: TODAY });
    expect(await c.passes.get(p.id)).toMatchObject({
      vehicleId: v.id,
      feePaise: 5000,
      shift: 'morning',
      syncState: 'synced',
      deviceCreatedAt: p.deviceCreatedAt,
    });
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ regKey: 'JH01CD5678', isActive: true });
  });

  it('end to end: a pass without a registration is pushed with no vehicle and comes back from the pull as such', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const p = await c.passes.createWithoutVehicle({ vehicleTypeId: VT.tempo, officerId: off.id });

    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done', pushed: 1, rejected: 0 });

    expect(c.fake.state.passes.get(p.id)).toMatchObject({ vehicleId: null, regNoSnapshot: null, feePaise: 2000 });
    expect(await c.passes.get(p.id)).toMatchObject({ vehicleId: null, regNoSnapshot: null, syncState: 'synced' });
  });

  it('a pass stays pending while a later change for it waits in the outbox', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.passes.voidPass(p.id, 'dup', off.id);
    const all = await rows(c);

    await applyPushResults(c.db, all.slice(0, 2), [
      { id: v.id, status: 'accepted' },
      { id: p.id, status: 'accepted' },
    ]);
    expect((await c.passes.get(p.id))?.syncState).toBe('pending');

    await applyPushResults(c.db, all.slice(2), [{ id: p.id, status: 'duplicate' }]);
    expect((await c.passes.get(p.id))?.syncState).toBe('synced');
  });
});

describe('vehicle merges', () => {
  it('merge remaps pending passes, their outbox items and forms holding the old id', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'jh 01 cd 5678', vehicleTypeId: VT.tempo });
    const p1 = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    const p2 = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.passes.voidPass(p2.id, 'dup', off.id);
    const [vehicleRow] = await rows(c);

    // the vehicle went alone in an earlier chunk; the server already had this registration as a car
    const counts = await applyPushResults(c.db, [vehicleRow!], [{ id: v.id, status: 'merged', canonicalId: 'srv-veh' }]);

    expect(counts).toEqual({ pushed: 1, merged: 1, rejected: 0 });
    expect(await c.db.vehicles.get(v.id)).toBeUndefined();
    expect(await c.db.vehicles.get('srv-veh')).toMatchObject({ regKey: 'JH01CD5678', isActive: true });
    for (const id of [p1.id, p2.id]) {
      // the pass keeps its own type and fee snapshots
      expect(await c.passes.get(id)).toMatchObject({ vehicleId: 'srv-veh', vehicleTypeId: VT.tempo, feePaise: 2000, syncState: 'pending' });
    }
    expect(await payloadsOf(c)).toEqual([
      { kind: 'passCreate', p: expect.objectContaining({ id: p1.id, vehicleId: 'srv-veh' }) },
      { kind: 'passCreate', p: expect.objectContaining({ id: p2.id, vehicleId: 'srv-veh' }) },
      { kind: 'passVoid', p: expect.objectContaining({ id: p2.id }) },
    ]);
    expect(await kvValue(c, `idAlias:${v.id}`)).toBe('srv-veh');
    // a form opened before the merge still holds the old id
    const p3 = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    expect(p3.vehicleId).toBe('srv-veh');
  });

  it('a lost merged answer comes back as duplicate with canonicalId and is applied the same way', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    const [vehicleRow] = await rows(c);

    await applyPushResults(c.db, [vehicleRow!], [{ id: v.id, status: 'duplicate', canonicalId: 'srv-veh' }]);

    expect((await c.passes.get(p.id))?.vehicleId).toBe('srv-veh');
  });

  it('end to end: two devices add the same registration; the second device passes land on the first vehicle', async () => {
    const c = await setup();
    const { off } = await ready(c);
    c.fake.state.vehicles.set('srv-veh', { id: 'srv-veh', regNo: 'JH01CD5678', vehicleTypeId: VT.car, isActive: true });
    const v = await c.vehicles.add({ regNo: 'JH 01 CD 5678', vehicleTypeId: VT.goods });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });

    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done', pushed: 2, merged: 1, rejected: 0 });

    // the server stored the pass on the canonical vehicle with the device's type and fee
    expect(c.fake.state.passes.get(p.id)).toMatchObject({ vehicleId: 'srv-veh', vehicleTypeId: VT.goods, feePaise: 5000 });
    expect(await c.passes.get(p.id)).toMatchObject({ vehicleId: 'srv-veh', vehicleTypeId: VT.goods, syncState: 'synced' });
    // the first type wins on the vehicle
    expect(await c.db.vehicles.get('srv-veh')).toMatchObject({ vehicleTypeId: VT.car });
    expect(await c.db.vehicles.count()).toBe(1);
  });

  it('an officer merge remaps pending passes too', async () => {
    const c = await setup();
    await c.db.vehicleTypes.bulkPut(seedTypes);
    await c.db.feeHistory.bulkPut(seedFees);
    const off = await c.officers.add('Rakesh Kumar');
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.passes.voidPass(p.id, 'dup', off.id);
    await c.db.kv.put({ key: DUTY_OFFICER_KEY, value: off.id });
    const [offRow] = await rows(c);

    await applyPushResults(c.db, [offRow!], [{ id: off.id, status: 'merged', canonicalId: 'srv-off' }]);

    expect((await c.passes.get(p.id))?.officerId).toBe('srv-off');
    expect((await payloadsOf(c)).filter((x) => x.kind !== 'vehicle').map((x) => x.p.officerId)).toEqual(['srv-off', 'srv-off']);
  });
});

describe('rejected vehicles and passes', () => {
  it('a rejected pass void with the server pass replaces the local copy and keeps needsAdmin', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.passes.voidPass(p.id, 'dup', off.id);
    const all = await rows(c);
    const server = sPass({ id: p.id, vehicleId: v.id, businessDate: YESTERDAY, shift: 'evening', feePaise: 4500, feeDiffers: true, deviceCreatedAt: '2026-12-07T09:13:00+00:00' });

    const counts = await applyPushResults(c.db, all, [
      { id: v.id, status: 'accepted' },
      { id: p.id, status: 'accepted' },
      { id: p.id, status: 'rejected', code: 'DAY_LOCKED', pass: server },
    ]);

    expect(counts).toEqual({ pushed: 2, merged: 0, rejected: 1 });
    expect(await rows(c)).toEqual([]);
    expect(await c.passes.get(p.id)).toMatchObject({
      businessDate: YESTERDAY,
      shift: 'evening',
      feePaise: 4500,
      feeDiffers: true,
      isVoided: false,
      deviceCreatedAt: '2026-12-07T09:13:00.000Z',
      syncState: 'needsAdmin',
    });
  });

  it('a rejected pass without a server copy is only marked; a rejected vehicle is no longer offered', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    const all = await rows(c);

    await applyPushResults(c.db, all, [
      { id: v.id, status: 'rejected', code: 'VALIDATION' },
      { id: p.id, status: 'rejected', code: 'VALIDATION' },
    ]);

    expect(await c.passes.get(p.id)).toMatchObject({ feePaise: 5000, syncState: 'needsAdmin' });
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ isActive: false });
    expect(await c.vehicles.search('JH01')).toEqual([]);
  });

  it('end to end: a void of yesterday pass comes back DAY_LOCKED with the server copy', async () => {
    const c = await setup('2026-12-07T10:00:00Z', YESTERDAY);
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.engine.runOnce();
    c.clock.set('2026-12-07T18:29:00Z'); // 23:59 IST, still the pass's day on the device
    await c.passes.voidPass(p.id, 'late', off.id);
    c.fake.state.businessDate = TODAY; // the server is already past midnight

    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done', rejected: 1 });
    expect(await c.passes.get(p.id)).toMatchObject({ isVoided: false, syncState: 'needsAdmin', businessDate: YESTERDAY });
  });
});

describe('pull v2', () => {
  it('fee snapshot of an existing pass is unchanged after a later feeHistory pull', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const before = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.engine.runOnce();
    expect((await c.passes.get(before.id))?.syncState).toBe('synced');

    // the fee changes on another device, effective today, and the type is renamed
    c.fake.state.feeHistory = [
      { id: 'car-up', vehicleTypeId: VT.car, feePaise: 7000, effectiveFrom: TODAY, changedByRole: 'Officer', officerName: 'Sita Devi', reason: null, createdAt: '2026-12-08T04:45:00+00:00' },
      ...wireFees(),
    ];
    c.fake.state.vehicleTypes = c.fake.state.vehicleTypes.map((t) => (t.id === VT.car ? { ...t, name: 'Car / jeep' } : t));
    c.clock.advanceMs(60_000);
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done' });

    expect(await c.passes.get(before.id)).toMatchObject({ feePaise: 5000, vehicleTypeNameSnapshot: 'Car', syncState: 'synced' });
    expect(await c.fees.currentFee(VT.car, TODAY)).toBe(7000);
    const after = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    expect(after).toMatchObject({ feePaise: 7000, vehicleTypeNameSnapshot: 'Car / jeep' });
    // and a pending pass keeps its fee through a pull as well
    await c.db.feeHistory.clear();
    await ingestPull(c.db, pull({ vehicleTypes: seedTypes, feeHistory: wireFees(), passes: [] }), c.clock.now);
    expect((await c.passes.get(after.id))?.feePaise).toBe(7000);
  });

  it('replaces types and fee history, and exposes them through the fee repo', async () => {
    const c = await setup();
    await ingestPull(c.db, pull({ vehicleTypes: seedTypes, feeHistory: wireFees() }));
    await ingestPull(
      c.db,
      pull({
        vehicleTypes: [{ ...seedTypes[4]!, isActive: false }, seedTypes[2]!],
        feeHistory: [
          { id: 'f2', vehicleTypeId: VT.car, feePaise: 6000, effectiveFrom: '2026-12-10', changedByRole: 'Admin', officerName: null, reason: 'new rate', createdAt: '2026-12-08T05:00:00.1234567+05:30' },
          { id: 'f1', vehicleTypeId: VT.car, feePaise: 5000, effectiveFrom: '2000-01-01', changedByRole: 'System', officerName: null, reason: 'Initial fee', createdAt: '2026-12-01T00:00:00+00:00' },
        ],
      }),
    );

    expect((await c.fees.types()).map((t) => [t.name, t.isActive])).toEqual([
      ['Car', true],
      ['Tempo', false],
    ]);
    expect((await c.fees.history()).map((f) => [f.id, f.createdAt])).toEqual([
      ['f2', '2026-12-07T23:30:00.123Z'],
      ['f1', '2026-12-01T00:00:00.000Z'],
    ]);
    expect(await c.fees.currentFee(VT.car, '2026-12-09')).toBe(5000);
    expect(await c.fees.currentFee(VT.car, '2026-12-10')).toBe(6000);
    expect(await c.fees.currentFee(VT.tempo, '2026-12-10')).toBeNull();
  });

  it('a pull without the v2 members (an older server) leaves the v2 cache alone', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const p = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.engine.runOnce();

    c.fake.state.v2 = false;
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done' });

    expect(await c.db.vehicleTypes.count()).toBe(5);
    expect(await c.db.feeHistory.count()).toBe(5);
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ isActive: true });
    expect(await c.passes.get(p.id)).toMatchObject({ syncState: 'synced' });
  });

  it('replaces passes of today and yesterday, keeping local ones still in the outbox', async () => {
    const c = await setup();
    await c.db.vehicleTypes.bulkPut(seedTypes);
    await c.db.feeHistory.bulkPut(seedFees);
    const off = await c.officers.add('Rakesh Kumar');
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const pendingVoid = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    const synced = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    const flagged = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    const vanished = await c.passes.create({ vehicleId: v.id, officerId: off.id });
    await c.outbox.remove((await rows(c)).map((r) => r.id));
    await c.db.passes.toCollection().modify({ syncState: 'synced' });
    await c.db.passes.update(flagged.id, { syncState: 'needsAdmin' });
    await c.passes.voidPass(pendingVoid.id, 'dup', off.id); // back in the outbox
    const old: Pass = { ...synced, id: 'old', businessDate: '2026-12-01', syncState: 'synced' };
    await c.db.passes.add(old);

    await ingestPull(
      c.db,
      pull({
        passes: [
          sPass({ id: pendingVoid.id }),
          sPass({ id: synced.id, isVoided: true, voidReason: 'admin', feeDiffers: true }),
          sPass({ id: flagged.id, feePaise: 4000 }),
          sPass({ id: 'from-server', businessDate: YESTERDAY, shift: 'evening', deviceCreatedAt: '2026-12-07T15:00:00.1234567+05:30' }),
        ],
      }),
    );

    expect(await c.passes.get(pendingVoid.id)).toMatchObject({ isVoided: true, syncState: 'pending' });
    expect(await c.passes.get(synced.id)).toMatchObject({ isVoided: true, voidReason: 'admin', feeDiffers: true, syncState: 'synced' });
    expect(await c.passes.get(flagged.id)).toMatchObject({ feePaise: 4000, syncState: 'needsAdmin' });
    expect(await c.passes.get('from-server')).toMatchObject({
      businessDate: YESTERDAY,
      shift: 'evening',
      deviceCreatedAt: '2026-12-07T09:30:00.123Z',
      syncState: 'synced',
    });
    expect(await c.passes.get(vanished.id)).toBeNull();
    expect(await c.passes.get('old')).toMatchObject({ syncState: 'synced' });
  });

  it('upserts active vehicles, deactivates synced ones not listed, and waits for the merge of a pending one', async () => {
    const c = await setup();
    await c.db.vehicleTypes.bulkPut(seedTypes);
    const off = await c.officers.add('Rakesh Kumar');
    const gone = await c.vehicles.add({ regNo: 'BR06AB1111', vehicleTypeId: VT.tempo });
    const kept = await c.vehicles.add({ regNo: 'JH05XY0001', vehicleTypeId: VT.goods });
    await c.outbox.remove((await rows(c)).filter((r) => r.kind === 'vehicle').map((r) => r.id));
    const local = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car }); // not pushed yet

    await ingestPull(
      c.db,
      pull({
        officers: [{ id: off.id, name: 'Rakesh Kumar' }],
        vehicles: [
          { id: kept.id, regNo: 'JH 05 XY 0001', vehicleTypeId: VT.car, isActive: true },
          { id: 'srv-veh', regNo: 'JH01CD5678', vehicleTypeId: VT.car, isActive: true },
          { id: 'new', regNo: 'MH12ZZ9999', vehicleTypeId: VT.busInter, isActive: true },
        ],
      }),
    );

    const all = Object.fromEntries((await c.db.vehicles.toArray()).map((x) => [x.id, x]));
    expect(all[kept.id]).toMatchObject({ regNo: 'JH 05 XY 0001', regKey: 'JH05XY0001', vehicleTypeId: VT.car, isActive: true, createdAt: kept.createdAt });
    expect(all[gone.id]).toMatchObject({ isActive: false });
    expect(all[local.id]).toMatchObject({ regKey: 'JH01CD5678', isActive: true });
    expect(all['srv-veh']).toBeUndefined();
    expect(all.new).toMatchObject({ regKey: 'MH12ZZ9999', isActive: true });
  });

  it('asks for the v2 members with v=2 on every pull', async () => {
    const c = await setup();
    await ready(c);
    await c.engine.runOnce();
    expect(c.fake.state.pullVersions.length).toBeGreaterThanOrEqual(2);
    expect(c.fake.state.pullVersions.every((v) => v === '2')).toBe(true);
    expect(await c.db.vehicleTypes.count()).toBe(5);
  });

  it('writes only the vehicles that changed; an unchanged list writes no vehicle row', async () => {
    const c = await setup();
    const list: PullVehicle[] = Array.from({ length: 300 }, (_, i) => ({
      id: `veh-${i}`,
      regNo: `JH01AA${String(i).padStart(4, '0')}`,
      vehicleTypeId: VT.car,
      isActive: true,
    }));
    await ingestPull(c.db, pull({ vehicles: list }), () => new Date('2026-12-08T04:30:00Z'));
    expect(await c.db.vehicles.count()).toBe(300);

    // Same list later: nothing rewritten.
    await ingestPull(c.db, pull({ vehicles: list }), () => new Date('2026-12-08T05:30:00Z'));
    const stamps = new Set((await c.db.vehicles.toArray()).map((v) => v.updatedAt));
    expect([...stamps]).toEqual(['2026-12-08T04:30:00.000Z']);

    // One renamed, one retyped, one new, one gone: only those rows are written.
    const next = list.slice(1).map((v) =>
      v.id === 'veh-5' ? { ...v, regNo: 'JH 01 AA 0005' } : v.id === 'veh-6' ? { ...v, vehicleTypeId: VT.tempo } : v,
    );
    next.push({ id: 'veh-new', regNo: 'BR01ZZ0001', vehicleTypeId: VT.goods, isActive: true });
    await ingestPull(c.db, pull({ vehicles: next }), () => new Date('2026-12-08T06:30:00Z'));
    const rowsNow = await c.db.vehicles.toArray();
    const touched = rowsNow.filter((v) => v.updatedAt === '2026-12-08T06:30:00.000Z').map((v) => v.id).sort();
    expect(touched).toEqual(['veh-5', 'veh-6', 'veh-new']);
    expect(await c.db.vehicles.get('veh-0')).toMatchObject({ isActive: false });
    expect(await c.db.vehicles.get('veh-5')).toMatchObject({ regNo: 'JH 01 AA 0005', regKey: 'JH01AA0005', isActive: true });
    expect(await c.db.vehicles.get('veh-6')).toMatchObject({ vehicleTypeId: VT.tempo });
  });

  it('two vehicles that swap registrations are both rewritten', async () => {
    const c = await setup();
    const a = { id: 'a', regNo: 'JH01AA0001', vehicleTypeId: VT.car, isActive: true };
    const b = { id: 'b', regNo: 'JH01AA0002', vehicleTypeId: VT.car, isActive: true };
    await ingestPull(c.db, pull({ vehicles: [a, b] }));
    await ingestPull(c.db, pull({ vehicles: [{ ...a, regNo: b.regNo }, { ...b, regNo: a.regNo }] }));
    expect(await c.db.vehicles.get('a')).toMatchObject({ regKey: 'JH01AA0002', isActive: true });
    expect(await c.db.vehicles.get('b')).toMatchObject({ regKey: 'JH01AA0001', isActive: true });
  });

  it('a synced vehicle the server no longer lists stays active while a pending pass uses it', async () => {
    const c = await setup();
    await c.db.vehicleTypes.bulkPut(seedTypes);
    await c.db.feeHistory.bulkPut(seedFees);
    const off = await c.officers.add('Rakesh Kumar');
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.outbox.remove((await rows(c)).map((r) => r.id));
    await c.passes.create({ vehicleId: v.id, officerId: off.id });

    await ingestPull(c.db, pull({ officers: [{ id: off.id, name: 'Rakesh Kumar' }], vehicles: [] }));

    expect(await c.db.vehicles.get(v.id)).toMatchObject({ isActive: true });
  });

  it('officers used only by pending passes stay active', async () => {
    const c = await setup();
    await c.db.vehicleTypes.bulkPut(seedTypes);
    await c.db.feeHistory.bulkPut(seedFees);
    const off = await c.officers.add('Rakesh Kumar');
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.outbox.remove((await rows(c)).map((r) => r.id));
    await c.passes.create({ vehicleId: v.id, officerId: off.id });

    await ingestPull(c.db, pull({ officers: [] }));

    expect((await c.db.officers.get(off.id))?.isActive).toBe(true);
  });

  it('takes the entry shift from the pull, and works it out when an older server leaves it out', async () => {
    const c = await setup();
    await ingestPull(
      c.db,
      pull({
        entries: [
          // clock-suspect: the server filed it by its receive time, so the wire shift wins
          { ...sEntry({ id: 'a', deviceCreatedAt: '2026-12-08T04:00:00+00:00' }), shift: 'evening' },
          sEntry({ id: 'b', deviceCreatedAt: '2026-12-08T07:30:00+00:00' }),
        ],
      }),
    );
    expect((await c.db.entries.get('a'))?.shift).toBe('evening');
    expect((await c.db.entries.get('b'))?.shift).toBe('evening');
  });

  it.each([
    ['a float fee', { feeHistory: [{ ...wireFees()[0]!, feePaise: 1.5 }] }],
    ['a pass with a string fee', { passes: [sPass({ id: 'x', feePaise: '5000' as unknown as number })] }],
    ['a pass with a bad shift', { passes: [sPass({ id: 'x', shift: 'night' as 'morning' })] }],
    ['an entry with a bad shift', { entries: [{ ...sEntry({ id: 'x' }), shift: 'noon' as 'morning' }] }],
    ['vehicles that are not a list', { vehicles: {} as unknown as [] }],
    ['a vehicle without a registration', { vehicles: [{ id: 'v', vehicleTypeId: VT.car, isActive: true } as never] }],
  ])('rejects a snapshot with %s and applies nothing', async (_label, over) => {
    const c = await setup();
    await expect(ingestPull(c.db, pull({ vehicleTypes: seedTypes, ...(over as Partial<PullResponse>) }))).rejects.toMatchObject({
      code: 'BAD_RESPONSE',
    });
    expect(await c.db.vehicleTypes.count()).toBe(0);
    expect(await c.db.passes.count()).toBe(0);
    expect(await c.db.entries.count()).toBe(0);
  });
});

describe('vehicle relisting', () => {
  it('setType items go in vehicles[] after the creates, with the pass items after them', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const old = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.outbox.remove((await rows(c)).map((r) => r.id));
    await c.vehicles.setType(old.id, VT.goods, off.id);
    const fresh = await c.vehicles.add({ regNo: 'BR06AB1111', vehicleTypeId: VT.tempo });
    const p = await c.passes.create({ vehicleId: fresh.id, officerId: off.id });

    const { body, order } = buildPushRequest(await rows(c), 'dev-1');

    expect(body.vehicles).toEqual([
      expect.objectContaining({ id: fresh.id, regNo: 'BR06AB1111' }),
      { op: 'setType', id: old.id, vehicleTypeId: VT.goods, officerId: off.id },
    ]);
    expect(body.passes!.map((x) => (x as { id: string }).id)).toEqual([p.id]);
    expect(order.map((r) => r.kind)).toEqual(['vehicle', 'vehicleType', 'passCreate']);
  });

  it('end to end: a new number with a pass, then a relist, reach the server and come back from the pull', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const first = await c.passes.createWithVehicle({ regNo: 'jh05xy12', vehicleTypeId: VT.car, officerId: off.id });
    expect((await c.engine.runOnce()).kind).toBe('done');
    expect(c.fake.state.vehicles.get(first.vehicle.id)).toMatchObject({ regNo: 'JH05XY0012', vehicleTypeId: VT.car });
    expect(c.fake.state.passes.get(first.pass.id)).toMatchObject({ vehicleId: first.vehicle.id, feePaise: 5000 });

    await c.passes.createWithVehicle({ regNo: 'JH05XY0012', vehicleTypeId: VT.goods, officerId: off.id, relist: true });
    const out = await c.engine.runOnce();

    expect(out).toMatchObject({ kind: 'done', rejected: 0 });
    expect(await rows(c)).toEqual([]);
    expect(c.fake.state.vehicles.get(first.vehicle.id)?.vehicleTypeId).toBe(VT.goods);
    expect((await c.db.vehicles.get(first.vehicle.id))?.vehicleTypeId).toBe(VT.goods);
  });

  it('a pull while a setType waits keeps the local type; once it is sent the server type shows', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.engine.runOnce();
    await c.vehicles.setType(v.id, VT.goods, off.id);
    const serverList = [{ id: v.id, regNo: 'JH01CD5678', vehicleTypeId: VT.car, isActive: true }];

    await ingestPull(c.db, pull({ officers: [{ id: off.id, name: 'Rakesh Kumar' }], vehicles: serverList }));
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ vehicleTypeId: VT.goods, isActive: true });
    expect(await rows(c)).toHaveLength(1);

    await c.outbox.remove((await rows(c)).map((r) => r.id));
    await ingestPull(c.db, pull({ officers: [{ id: off.id, name: 'Rakesh Kumar' }], vehicles: serverList }));
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ vehicleTypeId: VT.car });
  });

  it('a pending setType keeps its vehicle active when the pull no longer lists it', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.engine.runOnce();
    await c.vehicles.setType(v.id, VT.goods, off.id);
    await ingestPull(c.db, pull({ officers: [{ id: off.id, name: 'Rakesh Kumar' }], vehicles: [] }));
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ isActive: true, vehicleTypeId: VT.goods });
  });

  it('a merge remaps a pending setType (id and officer), here from a lost merged answer', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.vehicles.setType(v.id, VT.goods, off.id);
    const [vehicleRow] = await rows(c);

    await applyPushResults(c.db, [vehicleRow!], [{ id: v.id, status: 'merged', canonicalId: 'srv-veh' }]);

    expect(await payloadsOf(c)).toEqual([
      { kind: 'vehicleType', p: { op: 'setType', id: 'srv-veh', vehicleTypeId: VT.goods, officerId: off.id } },
    ]);
    expect(await c.db.vehicles.get('srv-veh')).toMatchObject({ regKey: 'JH01CD5678' });
  });

  it('an officer merge remaps the officerId of a pending setType', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.vehicles.setType(v.id, VT.goods, off.id);
    await c.outbox.remapId(off.id, 'srv-off');
    const items = await payloadsOf(c);
    expect(items.find((x) => x.kind === 'vehicleType')?.p).toMatchObject({ id: v.id, officerId: 'srv-off' });
  });

  it('a rejected setType is dropped without hiding the vehicle or touching its passes; the pull restores the server type', async () => {
    const c = await setup();
    const { off } = await ready(c);
    const v = await c.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    await c.engine.runOnce();
    const r = await c.passes.createWithVehicle({ regNo: 'JH01CD5678', vehicleTypeId: VT.goods, officerId: off.id, relist: true });
    const all = await rows(c);
    expect(all.map((x) => x.kind)).toEqual(['vehicleType', 'passCreate']);

    const counts = await applyPushResults(c.db, all, [
      { id: v.id, status: 'rejected', code: 'VALIDATION' },
      { id: r.pass.id, status: 'accepted' },
    ]);

    expect(counts).toEqual({ pushed: 1, merged: 0, rejected: 1 });
    expect(await rows(c)).toEqual([]);
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ isActive: true });
    expect(await c.passes.get(r.pass.id)).toMatchObject({ syncState: 'synced', vehicleTypeId: VT.goods });
    await ingestPull(c.db, pull({ officers: [{ id: off.id, name: 'Rakesh Kumar' }], vehicles: [{ id: v.id, regNo: 'JH01CD5678', vehicleTypeId: VT.car, isActive: true }] }));
    expect(await c.db.vehicles.get(v.id)).toMatchObject({ vehicleTypeId: VT.car });
  });
});
