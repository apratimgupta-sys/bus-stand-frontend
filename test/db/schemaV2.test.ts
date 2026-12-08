import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { BusType } from '@/core/busType';
import { openDb } from '@/db/client';
import { createBusRepo } from '@/repos/busRepo';
import { createEntryRepo } from '@/repos/entryRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { fakeClock, openTestDb } from '../helpers/testDb';

const v1Entry = (id: string, deviceCreatedAt: string) => ({
  id,
  busId: 'b',
  officerId: 'o',
  regNoSnapshot: 'JH01AB1234',
  busTypeSnapshot: 2,
  officerNameSnapshot: 'Rakesh Kumar',
  tickets: 1,
  amountPaise: 100,
  businessDate: '2026-12-03',
  deviceCreatedAt,
  isVoided: false,
  voidReason: null,
  syncState: 'synced',
  updatedAt: deviceCreatedAt,
});

describe('database version 2', () => {
  it('upgrading a version 1 database keeps every row and gives entries their shift from the device time', async () => {
    const name = `upgrade-${Date.now()}`;
    const old = new Dexie(name);
    old.version(1).stores({
      buses: 'id, &regKey',
      officers: 'id, &nameKey',
      entries: 'id, businessDate, busId, syncState',
      outbox: 'id, &seq, kind',
      kv: 'key',
    });
    await old.table('entries').bulkAdd([
      v1Entry('m', '2026-12-03T07:29:59.000Z'), // 12:59:59 IST
      v1Entry('e', '2026-12-03T07:30:00.000Z'), // 13:00:00 IST
      v1Entry('late', '2026-12-03T18:29:59.000Z'), // 23:59:59 IST
      v1Entry('early', '2026-12-02T18:30:00.000Z'), // 00:00 IST on 12-03
    ]);
    await old.table('outbox').add({ id: 'op', kind: 'bus', payloadJson: '{}', createdAt: 'x', attempts: 0, lastError: null, seq: 1 });
    old.close();

    const db = openDb(name);
    try {
      const shifts = Object.fromEntries((await db.entries.toArray()).map((e) => [e.id, e.shift]));
      expect(shifts).toEqual({ m: 'morning', e: 'evening', late: 'evening', early: 'morning' });
      expect(await db.entries.get('m')).toMatchObject({ tickets: 1, syncState: 'synced' });
      expect(await db.outbox.count()).toBe(1);
      expect(await db.vehicleTypes.count()).toBe(0);
      expect(await db.feeHistory.count()).toBe(0);
      expect(await db.vehicles.count()).toBe(0);
      expect(await db.passes.count()).toBe(0);
    } finally {
      db.close();
      await db.delete();
    }
  });

  it('new entries carry the shift of the instant their business date comes from', async () => {
    const db = openTestDb();
    const clock = fakeClock('2026-12-03T07:29:59Z');
    const bus = await createBusRepo(db, clock.now).add('JH01AB1234', BusType.Interstate);
    const off = await createOfficerRepo(db, clock.now).add('Rakesh Kumar');
    const entries = createEntryRepo(db, clock.now);
    const a = await entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    clock.set('2026-12-03T07:30:00Z');
    const b = await entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    clock.set('2026-12-03T18:30:00Z');
    const c = await entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    expect([a.shift, b.shift, [c.businessDate, c.shift]]).toEqual(['morning', 'evening', ['2026-12-04', 'morning']]);
    expect((await db.entries.get(a.id))?.shift).toBe('morning');
  });
});
