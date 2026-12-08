import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/core/errors';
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
});
