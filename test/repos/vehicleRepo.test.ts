import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/core/errors';
import { createOfficerRepo } from '@/repos/officerRepo';
import { createVehicleRepo } from '@/repos/vehicleRepo';
import { VT, seedFeeCache } from '../helpers/feeFixtures';
import { fakeClock, openTestDb, pending } from '../helpers/testDb';

const NOW = '2026-12-08T04:30:00Z'; // 10:00 IST

async function setup() {
  const db = openTestDb();
  const clock = fakeClock(NOW);
  await seedFeeCache(db);
  return { db, clock, vehicles: createVehicleRepo(db, clock.now) };
}

async function field(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);
    return (e as ValidationError).field;
  }
  throw new Error('did not throw');
}

describe('vehicleRepo', () => {
  it('add writes the vehicle and its outbox item together', async () => {
    const s = await setup();
    const v = await s.vehicles.add({ regNo: '  jh 01-cd 5678 ', vehicleTypeId: VT.car });

    expect(v).toMatchObject({
      regNo: 'jh 01-cd 5678',
      regKey: 'JH01CD5678',
      vehicleTypeId: VT.car,
      isActive: true,
      createdAt: '2026-12-08T04:30:00.000Z',
    });
    expect(await s.db.vehicles.get(v.id)).toEqual(v);
    const rows = await pending(s.db);
    expect(rows.map((r) => r.kind)).toEqual(['vehicle']);
    expect(JSON.parse(rows[0]!.payloadJson)).toEqual({
      id: v.id,
      regNo: 'jh 01-cd 5678',
      vehicleTypeId: VT.car,
      createdAt: '2026-12-08T04:30:00.000Z',
    });
  });

  it('the same registration in another spelling returns the vehicle already there, with no new item', async () => {
    const s = await setup();
    const v = await s.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const again = await s.vehicles.add({ regNo: 'jh-01 cd.5678', vehicleTypeId: VT.tempo });
    expect(again).toEqual(v);
    expect(await pending(s.db)).toHaveLength(1);
  });

  it.each([
    ['blank', '   '],
    ['symbols only', '--//..'],
    ['over 20 characters', 'A'.repeat(21)],
    ['a NUL character', 'JH01\u0000'],
  ])('refuses a registration that is %s', async (_label, regNo) => {
    const s = await setup();
    expect(await field(s.vehicles.add({ regNo, vehicleTypeId: VT.car }))).toBe('regNo');
    expect(await s.db.vehicles.count()).toBe(0);
    expect(await pending(s.db)).toEqual([]);
  });

  it('refuses an unknown or deactivated vehicle type', async () => {
    const s = await setup();
    expect(await field(s.vehicles.add({ regNo: 'JH01', vehicleTypeId: 'nope' }))).toBe('vehicleTypeId');
    await s.db.vehicleTypes.update(VT.goods, { isActive: false });
    expect(await field(s.vehicles.add({ regNo: 'JH01', vehicleTypeId: VT.goods }))).toBe('vehicleTypeId');
    expect(await pending(s.db)).toEqual([]);
  });

  it('nothing is kept when the outbox write fails', async () => {
    const s = await setup();
    s.db.outbox.hook('creating', () => {
      throw new Error('disk full');
    });
    await expect(s.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car })).rejects.toThrow('disk full');
    expect(await s.db.vehicles.count()).toBe(0);
  });

  it('findByReg matches any spelling; search lists active vehicles containing the query', async () => {
    const s = await setup();
    const a = await s.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
    const b = await s.vehicles.add({ regNo: 'BR06 AB 1111', vehicleTypeId: VT.tempo });
    const c = await s.vehicles.add({ regNo: 'JH05XY0001', vehicleTypeId: VT.goods });
    await s.db.vehicles.update(c.id, { isActive: false });

    expect((await s.vehicles.findByReg('jh 01 cd 5678'))?.id).toBe(a.id);
    expect((await s.vehicles.findByReg('JH05XY0001'))?.id).toBe(c.id); // inactive still found
    expect(await s.vehicles.findByReg('---')).toBeNull();
    expect(await s.vehicles.findByReg('UNKNOWN1')).toBeNull();
    expect((await s.vehicles.search('jh')).map((v) => v.id)).toEqual([a.id]);
    expect((await s.vehicles.search('11')).map((v) => v.id)).toEqual([b.id]);
    expect((await s.vehicles.search('')).map((v) => v.id)).toEqual([b.id, a.id]); // by registration key
  });

  describe('relisting and lookup', () => {
    async function withOfficer() {
      const s = await setup();
      const off = await createOfficerRepo(s.db, s.clock.now).add('Rakesh Kumar');
      await s.db.outbox.clear();
      return { ...s, off };
    }

    it('setType changes the local type and queues one vehicleType item, together', async () => {
      const s = await withOfficer();
      const v = await s.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
      await s.db.outbox.clear();
      s.clock.advanceMs(60_000);

      await s.vehicles.setType(v.id, VT.goods, s.off.id);

      expect(await s.db.vehicles.get(v.id)).toMatchObject({ vehicleTypeId: VT.goods, updatedAt: '2026-12-08T04:31:00.000Z' });
      const rows = await pending(s.db);
      expect(rows.map((r) => r.kind)).toEqual(['vehicleType']);
      expect(JSON.parse(rows[0]!.payloadJson)).toEqual({ op: 'setType', id: v.id, vehicleTypeId: VT.goods, officerId: s.off.id });
    });

    it('setType to the type it already has queues nothing; unknown vehicle, type or officer are refused', async () => {
      const s = await withOfficer();
      const v = await s.vehicles.add({ regNo: 'JH01CD5678', vehicleTypeId: VT.car });
      await s.db.outbox.clear();
      await s.vehicles.setType(v.id, VT.car, s.off.id);
      expect(await pending(s.db)).toHaveLength(0);
      expect(await field(s.vehicles.setType('nope', VT.goods, s.off.id))).toBe('vehicleId');
      expect(await field(s.vehicles.setType(v.id, 'nope', s.off.id))).toBe('vehicleTypeId');
      expect(await field(s.vehicles.setType(v.id, VT.goods, 'nope'))).toBe('officerId');
      expect(await pending(s.db)).toHaveLength(0);
    });

    it('findByKey finds inactive vehicles too; suggest lists active ones, prefix matches first', async () => {
      const s = await withOfficer();
      const a = await s.vehicles.add({ regNo: 'BR06AB1111', vehicleTypeId: VT.car });
      await s.vehicles.add({ regNo: 'JH01AB1234', vehicleTypeId: VT.car });
      await s.vehicles.add({ regNo: 'JH05XY0001', vehicleTypeId: VT.car });
      await s.vehicles.add({ regNo: 'MH12AB9999', vehicleTypeId: VT.car });
      await s.db.vehicles.update(a.id, { isActive: false });

      expect((await s.vehicles.findByKey('BR06AB1111'))?.id).toBe(a.id);
      expect(await s.vehicles.findByKey('ZZ99ZZ9999')).toBeNull();
      // 'AB': substring matches only, key order; the inactive one is left out
      expect((await s.vehicles.suggest('ab')).map((v) => v.regKey)).toEqual(['JH01AB1234', 'MH12AB9999']);
      // 'JH0': prefix matches before substring ones
      expect((await s.vehicles.suggest('jh0')).map((v) => v.regKey)).toEqual(['JH01AB1234', 'JH05XY0001']);
      expect((await s.vehicles.suggest('1', 2)).map((v) => v.regKey)).toEqual(['JH01AB1234', 'JH05XY0001']);
      expect(await s.vehicles.suggest('  ')).toEqual([]);
    });

    it('suggest puts a prefix match ahead of an earlier substring match', async () => {
      const s = await withOfficer();
      await s.vehicles.add({ regNo: 'AA01B1234', vehicleTypeId: VT.car }); // contains B1, key order first
      await s.vehicles.add({ regNo: 'B1ZZ0001', vehicleTypeId: VT.car });
      expect((await s.vehicles.suggest('b1')).map((v) => v.regKey)).toEqual(['B1ZZ0001', 'AA01B1234']);
    });

    it.each([
      ['trade (older)', 'JH01TC123', 'JH01TC0123'],
      ['trade (2022+)', 'JH01A1234TC12', 'JH01A1234TC0012'],
      ['series-less state', 'JH01123', 'JH010123'],
    ])('findByKey finds a %s number saved unpadded by the padded spelling and back', async (_n, saved, padded) => {
      const s = await withOfficer();
      const v = await s.vehicles.add({ regNo: saved, vehicleTypeId: VT.car });
      expect((await s.vehicles.findByKey(padded))?.id).toBe(v.id);
      expect((await s.vehicles.findByKey(saved))?.id).toBe(v.id);
    });

    it('findByKey also finds the number saved without the leading zeros', async () => {
      const s = await withOfficer();
      const v = await s.vehicles.add({ regNo: 'JH01AB123', vehicleTypeId: VT.car });
      expect((await s.vehicles.findByKey('JH01AB0123'))?.id).toBe(v.id);
      expect((await s.vehicles.findByKey('JH01AB123'))?.id).toBe(v.id);
    });
  });
});
