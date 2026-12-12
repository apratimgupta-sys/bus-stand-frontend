import { describe, expect, it } from 'vitest';
import { DayLockedError, NotFoundError, ValidationError } from '@/core/errors';
import { createOfficerRepo } from '@/repos/officerRepo';
import { createPassRepo } from '@/repos/passRepo';
import { createVehicleRepo } from '@/repos/vehicleRepo';
import { createOutbox } from '@/sync/outbox';
import { VT, feeRow, seedFeeCache } from '../helpers/feeFixtures';
import { clearOutbox, fakeClock, openTestDb, pending } from '../helpers/testDb';

const NOW = '2026-12-08T04:30:00Z'; // 10:00 IST, morning
const TODAY = '2026-12-08';

async function setup(startIso = NOW, { fees = true } = {}) {
  const db = openTestDb();
  const clock = fakeClock(startIso);
  if (fees) await seedFeeCache(db);
  else await db.vehicleTypes.put({ id: VT.car, name: 'Car', sortOrder: 3, isActive: true });
  const vehicles = createVehicleRepo(db, clock.now);
  const officers = createOfficerRepo(db, clock.now);
  const passes = createPassRepo(db, clock.now);
  const car = await vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
  const tempo = await vehicles.add({ regNo: 'BR06AB1111', vehicleTypeId: VT.tempo }).catch(() => null);
  const off = await officers.add('Rakesh Kumar');
  await clearOutbox(db);
  return { db, clock, vehicles, officers, passes, car, tempo: tempo!, off };
}

type Db = Awaited<ReturnType<typeof setup>>['db'];
const payloads = async (db: Db) =>
  (await pending(db)).map((r) => ({ kind: r.kind, id: r.id, p: JSON.parse(r.payloadJson) as Record<string, unknown> }));

async function field(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);
    return (e as ValidationError).field;
  }
  throw new Error('did not throw');
}

describe('passRepo.create', () => {
  it('writes the pass with its snapshots and the outbox item together', async () => {
    const s = await setup();
    const p = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });

    expect(p).toEqual({
      id: p.id,
      vehicleId: s.car.id,
      regNoSnapshot: 'JH01CD5678',
      vehicleTypeId: VT.car,
      vehicleTypeNameSnapshot: 'Car',
      feePaise: 5000,
      feeDiffers: false,
      officerId: s.off.id,
      officerNameSnapshot: 'Rakesh Kumar',
      businessDate: TODAY,
      shift: 'morning',
      deviceCreatedAt: '2026-12-08T04:30:00.000Z',
      isVoided: false,
      voidReason: null,
      syncState: 'pending',
      updatedAt: '2026-12-08T04:30:00.000Z',
    });
    expect(await s.db.passes.get(p.id)).toEqual(p);
    const items = await payloads(s.db);
    expect(items.map((x) => x.kind)).toEqual(['passCreate']);
    expect(items[0]!.p).toEqual({
      op: 'create',
      id: p.id,
      vehicleId: s.car.id,
      officerId: s.off.id,
      vehicleTypeId: VT.car,
      feePaise: 5000,
      deviceCreatedAt: '2026-12-08T04:30:00.000Z',
    });
  });

  it('nothing is kept when the outbox write fails', async () => {
    const s = await setup();
    s.db.outbox.hook('creating', () => {
      throw new Error('disk full');
    });
    await expect(s.passes.create({ vehicleId: s.car.id, officerId: s.off.id })).rejects.toThrow('disk full');
    expect(await s.db.passes.count()).toBe(0);
  });

  it('refuses with NO_FEES when the fee list was never pulled, writing nothing', async () => {
    const s = await setup(NOW, { fees: false });
    expect(await field(s.passes.create({ vehicleId: s.car.id, officerId: s.off.id }))).toBe('NO_FEES');
    expect(await s.db.passes.count()).toBe(0);
    expect(await pending(s.db)).toEqual([]);
  });

  it('takes the fee in force on the IST date of the pass, switching at IST midnight', async () => {
    const s = await setup('2026-12-08T18:29:59Z'); // 23:59:59 IST on 12-08
    await s.db.feeHistory.put(
      feeRow({ id: 'car-up', vehicleTypeId: VT.car, feePaise: 6000, effectiveFrom: '2026-12-09', createdAt: '2026-12-08T06:00:00.000Z' }),
    );
    const late = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    expect(late).toMatchObject({ businessDate: '2026-12-08', shift: 'evening', feePaise: 5000 });

    s.clock.set('2026-12-08T18:30:00Z'); // 00:00:00 IST on 12-09
    const early = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    expect(early).toMatchObject({ businessDate: '2026-12-09', shift: 'morning', feePaise: 6000 });
  });

  it.each([
    ['2026-12-08T07:29:59Z', 'morning'], // 12:59:59 IST
    ['2026-12-08T07:30:00Z', 'evening'], // 13:00:00 IST
  ] as const)('a pass made at %s is %s', async (iso, shift) => {
    const s = await setup(iso);
    expect((await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id })).shift).toBe(shift);
  });

  it('uses the vehicle type of the vehicle, with that type fee', async () => {
    const s = await setup();
    const p = await s.passes.create({ vehicleId: s.tempo.id, officerId: s.off.id });
    expect(p).toMatchObject({ vehicleTypeId: VT.tempo, vehicleTypeNameSnapshot: 'Tempo', feePaise: 2000 });
  });

  it('refuses unknown vehicles and officers', async () => {
    const s = await setup();
    expect(await field(s.passes.create({ vehicleId: 'nope', officerId: s.off.id }))).toBe('vehicleId');
    expect(await field(s.passes.create({ vehicleId: s.car.id, officerId: 'nope' }))).toBe('officerId');
    expect(await pending(s.db)).toEqual([]);
  });

  it('accepts a vehicle id the server merged into another one', async () => {
    const s = await setup();
    await createOutbox(s.db).remapId(s.car.id, 'srv-car');
    const p = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    expect(p.vehicleId).toBe('srv-car');
    expect((await payloads(s.db))[0]!.p).toMatchObject({ vehicleId: 'srv-car' });
  });

  it('keeps its fee snapshot when the fee list changes later', async () => {
    const s = await setup();
    const p = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    await s.db.feeHistory.put(
      feeRow({ id: 'car-up', vehicleTypeId: VT.car, feePaise: 9000, effectiveFrom: TODAY, createdAt: '2026-12-08T05:00:00.000Z' }),
    );
    await s.db.vehicleTypes.update(VT.car, { name: 'Car / jeep' });
    expect(await s.passes.get(p.id)).toMatchObject({ feePaise: 5000, vehicleTypeNameSnapshot: 'Car' });
    s.clock.advanceMs(60_000);
    expect(await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id })).toMatchObject({
      feePaise: 9000,
      vehicleTypeNameSnapshot: 'Car / jeep',
    });
  });
});

describe('passRepo.voidPass', () => {
  it('needs a reason and writes a void with a fresh opId and the officer on duty', async () => {
    const s = await setup();
    const p = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    const other = await s.officers.add('Sita Devi');
    await clearOutbox(s.db);

    expect(await field(s.passes.voidPass(p.id, '   ', s.off.id))).toBe('reason');
    const v = await s.passes.voidPass(p.id, '  Wrong vehicle ', other.id);

    expect(v).toMatchObject({ isVoided: true, voidReason: 'Wrong vehicle', syncState: 'pending', officerId: s.off.id });
    const items = await payloads(s.db);
    expect(items.map((x) => x.kind)).toEqual(['passVoid']);
    expect(items[0]!.p).toEqual({ op: 'void', opId: items[0]!.id, id: p.id, officerId: other.id, voidReason: 'Wrong vehicle' });

    // a second void changes nothing
    await s.passes.voidPass(p.id, 'again', s.off.id);
    expect(await pending(s.db)).toHaveLength(1);
  });

  it('is refused after the business date and for unknown passes', async () => {
    const s = await setup();
    const p = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    s.clock.set('2026-12-08T18:30:00Z');
    await expect(s.passes.voidPass(p.id, 'late', s.off.id)).rejects.toBeInstanceOf(DayLockedError);
    await expect(s.passes.voidPass('nope', 'x', s.off.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await s.passes.get(p.id))?.isVoided).toBe(false);
  });
});

describe('passRepo.getDay', () => {
  it('lists the day newest first and totals non-voided passes by type and shift', async () => {
    const s = await setup('2026-12-08T03:00:00Z'); // 08:30 IST
    const a = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    s.clock.set('2026-12-08T05:00:00Z');
    const b = await s.passes.create({ vehicleId: s.tempo.id, officerId: s.off.id });
    s.clock.set('2026-12-08T09:00:00Z'); // 14:30 IST
    const c = await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id });
    const d = await s.passes.create({ vehicleId: s.tempo.id, officerId: s.off.id });
    await s.passes.voidPass(d.id, 'dup', s.off.id);
    s.clock.set('2026-12-09T03:00:00Z');
    await s.passes.create({ vehicleId: s.car.id, officerId: s.off.id }); // another day

    const day = await s.passes.getDay(TODAY);

    expect(day.passes.map((p) => p.id)).toEqual([d.id, c.id, b.id, a.id]);
    expect(day.totals).toEqual({
      count: 3,
      feePaise: 12000,
      byType: [
        { vehicleTypeId: VT.car, vehicleTypeName: 'Car', count: 2, feePaise: 10000 },
        { vehicleTypeId: VT.tempo, vehicleTypeName: 'Tempo', count: 1, feePaise: 2000 },
      ],
      byShift: [
        { shift: 'morning', count: 2, feePaise: 7000 },
        { shift: 'evening', count: 1, feePaise: 5000 },
      ],
    });
  });

  it('an empty day has both shifts at zero', async () => {
    const s = await setup();
    expect(await s.passes.getDay('2026-01-01')).toEqual({
      passes: [],
      totals: {
        count: 0,
        feePaise: 0,
        byType: [],
        byShift: [
          { shift: 'morning', count: 0, feePaise: 0 },
          { shift: 'evening', count: 0, feePaise: 0 },
        ],
      },
    });
    expect(await s.passes.get('nope')).toBeNull();
  });

  describe('createWithVehicle', () => {
    it('a new number: vehicle and pass with their outbox items, one transaction, in order', async () => {
      const s = await setup();
      const r = await s.passes.createWithVehicle({ regNo: 'jh 05 xy 12', vehicleTypeId: VT.goods, officerId: s.off.id });

      expect(r.vehicleCreated).toBe(true);
      expect(r.vehicle).toMatchObject({ regNo: 'JH05XY0012', regKey: 'JH05XY0012', vehicleTypeId: VT.goods, isActive: true });
      expect(r.pass).toMatchObject({
        vehicleId: r.vehicle.id,
        regNoSnapshot: 'JH05XY0012',
        vehicleTypeId: VT.goods,
        vehicleTypeNameSnapshot: 'Goods vehicle',
        feePaise: 5000,
        syncState: 'pending',
      });
      expect(await s.db.passes.get(r.pass.id)).toEqual(r.pass);
      expect((await payloads(s.db)).map((x) => x.kind)).toEqual(['vehicle', 'passCreate']);
    });

    it('the registration stays as typed when it has no known format ("Use anyway")', async () => {
      const s = await setup();
      const r = await s.passes.createWithVehicle({ regNo: 'x-1', vehicleTypeId: VT.car, officerId: s.off.id });
      expect(r.vehicle.regNo).toBe('X1');
    });

    it('a number typed without zeros reuses the vehicle saved either way and creates only a pass', async () => {
      const s = await setup();
      const old = await s.vehicles.add({ regNo: 'JH01AB123', vehicleTypeId: VT.car });
      await clearOutbox(s.db);
      const a = await s.passes.createWithVehicle({ regNo: 'JH01AB0123', vehicleTypeId: VT.car, officerId: s.off.id });
      const b = await s.passes.createWithVehicle({ regNo: 'jh01ab123', vehicleTypeId: VT.car, officerId: s.off.id });
      expect([a.vehicleCreated, b.vehicleCreated]).toEqual([false, false]);
      expect([a.vehicle.id, b.vehicle.id]).toEqual([old.id, old.id]);
      expect((await payloads(s.db)).map((x) => x.kind)).toEqual(['passCreate', 'passCreate']);
    });

    it.each([
      ['trade', 'JH01TC123', 'JH01TC0123'],
      ['series-less state', 'JH01123', 'JH010123'],
    ])('a %s number saved unpadded is reused when typed padded', async (_n, saved, typed) => {
      const s = await setup();
      const old = await s.vehicles.add({ regNo: saved, vehicleTypeId: VT.car });
      await clearOutbox(s.db);
      const r = await s.passes.createWithVehicle({ regNo: typed, vehicleTypeId: VT.car, officerId: s.off.id });
      expect(r.vehicleCreated).toBe(false);
      expect(r.vehicle.id).toBe(old.id);
      expect((await payloads(s.db)).map((x) => x.kind)).toEqual(['passCreate']);
    });

    it('an existing vehicle keeps its type unless relist is set; the pass takes the chosen type either way', async () => {
      const s = await setup();
      const plain = await s.passes.createWithVehicle({ regNo: 'JH01CD5678', vehicleTypeId: VT.tempo, officerId: s.off.id });
      expect(plain.pass).toMatchObject({ vehicleTypeId: VT.tempo, feePaise: 2000 });
      expect((await s.db.vehicles.get(s.car.id))?.vehicleTypeId).toBe(VT.car);
      expect((await payloads(s.db)).map((x) => x.kind)).toEqual(['passCreate']);
    });

    it('relist changes the local type and queues setType before the pass', async () => {
      const s = await setup();
      const r = await s.passes.createWithVehicle({ regNo: 'JH01CD5678', vehicleTypeId: VT.tempo, officerId: s.off.id, relist: true });
      expect(r.vehicleCreated).toBe(false);
      expect((await s.db.vehicles.get(s.car.id))?.vehicleTypeId).toBe(VT.tempo);
      const items = await payloads(s.db);
      expect(items.map((x) => x.kind)).toEqual(['vehicleType', 'passCreate']);
      expect(items[0]!.p).toEqual({ op: 'setType', id: s.car.id, vehicleTypeId: VT.tempo, officerId: s.off.id });
    });

    it('relist on a new number just creates the vehicle with that type (no setType)', async () => {
      const s = await setup();
      await s.passes.createWithVehicle({ regNo: 'JH05XY0012', vehicleTypeId: VT.tempo, officerId: s.off.id, relist: true });
      expect((await payloads(s.db)).map((x) => x.kind)).toEqual(['vehicle', 'passCreate']);
    });

    it('with no fee for the type nothing is written, not even the vehicle', async () => {
      const s = await setup(NOW, { fees: false });
      await clearOutbox(s.db);
      expect(
        await field(s.passes.createWithVehicle({ regNo: 'JH05XY0012', vehicleTypeId: VT.car, officerId: s.off.id })),
      ).toBe('NO_FEES');
      expect(await s.db.vehicles.where('regKey').equals('JH05XY0012').count()).toBe(0);
      expect(await pending(s.db)).toHaveLength(0);
      // a relist is rolled back too
      expect(
        await field(s.passes.createWithVehicle({ regNo: 'JH01CD5678', vehicleTypeId: VT.tempo, officerId: s.off.id, relist: true })),
      ).toBe('vehicleTypeId');
      expect((await s.db.vehicles.get(s.car.id))?.vehicleTypeId).toBe(VT.car);
    });

    it('refuses a blank number, an unknown officer and a deactivated type', async () => {
      const s = await setup();
      expect(await field(s.passes.createWithVehicle({ regNo: ' -- ', vehicleTypeId: VT.car, officerId: s.off.id }))).toBe('regNo');
      expect(await field(s.passes.createWithVehicle({ regNo: 'JH05XY0012', vehicleTypeId: VT.car, officerId: 'nope' }))).toBe('officerId');
      await s.db.vehicleTypes.update(VT.car, { isActive: false });
      expect(await field(s.passes.createWithVehicle({ regNo: 'JH05XY0012', vehicleTypeId: VT.car, officerId: s.off.id }))).toBe('vehicleTypeId');
      expect(await pending(s.db)).toHaveLength(0);
    });
  });

  describe('createWithoutVehicle', () => {
    it('saves a pass with no vehicle and no registration, charged the chosen type, and queues only the pass', async () => {
      const s = await setup();
      const pass = await s.passes.createWithoutVehicle({ vehicleTypeId: VT.tempo, officerId: s.off.id });

      expect(pass).toMatchObject({
        vehicleId: null,
        regNoSnapshot: null,
        vehicleTypeId: VT.tempo,
        feePaise: 2000,
        officerId: s.off.id,
        businessDate: TODAY,
        syncState: 'pending',
      });
      expect(await s.db.passes.get(pass.id)).toEqual(pass);
      expect(await s.db.vehicles.count()).toBe(2); // the two set up; none added
      const items = await payloads(s.db);
      expect(items.map((x) => x.kind)).toEqual(['passCreate']);
      expect(items[0]!.p).toMatchObject({ op: 'create', id: pass.id, vehicleId: null, vehicleTypeId: VT.tempo, feePaise: 2000 });
      // it counts in the day like any pass
      expect((await s.passes.getDay(TODAY)).totals).toMatchObject({ count: 1, feePaise: 2000 });
    });

    it('refuses with NO_FEES, an unknown officer or a deactivated type, writing nothing', async () => {
      const none = await setup(NOW, { fees: false });
      expect(await field(none.passes.createWithoutVehicle({ vehicleTypeId: VT.car, officerId: none.off.id }))).toBe('NO_FEES');
      const s = await setup();
      expect(await field(s.passes.createWithoutVehicle({ vehicleTypeId: VT.car, officerId: 'nope' }))).toBe('officerId');
      await s.db.vehicleTypes.update(VT.car, { isActive: false });
      expect(await field(s.passes.createWithoutVehicle({ vehicleTypeId: VT.car, officerId: s.off.id }))).toBe('vehicleTypeId');
      expect(await pending(s.db)).toHaveLength(0);
      expect(await pending(none.db)).toHaveLength(0);
    });
  });
});
