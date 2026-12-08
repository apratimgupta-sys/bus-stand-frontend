import { describe, expect, it } from 'vitest';
import { BusType } from '@/core/busType';
import { DayLockedError, NotFoundError, ValidationError } from '@/core/errors';
import { MAX_AMOUNT_PAISE, MAX_REASON, MAX_TICKETS } from '@/core/limits';
import { openDb } from '@/db/client';
import { createBusRepo } from '@/repos/busRepo';
import { createEntryRepo } from '@/repos/entryRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { createOutbox } from '@/sync/outbox';
import { clearOutbox, fakeClock, openTestDb, pending } from '../helpers/testDb';

// 2026-12-03 10:00 IST
const NOON_IST = '2026-12-03T04:30:00Z';

async function setup(startIso = NOON_IST) {
  const db = openTestDb();
  const clock = fakeClock(startIso);
  const buses = createBusRepo(db, clock.now);
  const officers = createOfficerRepo(db, clock.now);
  const entries = createEntryRepo(db, clock.now);
  const busA = await buses.add('JH01AB1234', BusType.Interstate);
  const busB = await buses.add('BR06C7781', BusType.Intrastate);
  const off = await officers.add('Rakesh Kumar');
  // start with an empty outbox so tests see only entry items
  await clearOutbox(db);
  return { db, clock, buses, officers, entries, busA, busB, off };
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

describe('entryRepo.create', () => {
  it('create_writes_pending_entry_and_outbox_item', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 42, amountPaise: 1260000 });
    expect(e).toMatchObject({
      busId: s.busA.id,
      officerId: s.off.id,
      regNoSnapshot: 'JH01AB1234',
      busTypeSnapshot: 2,
      officerNameSnapshot: 'Rakesh Kumar',
      tickets: 42,
      amountPaise: 1260000,
      businessDate: '2026-12-03',
      deviceCreatedAt: '2026-12-03T04:30:00.000Z',
      isVoided: false,
      voidReason: null,
      syncState: 'pending',
    });
    const items = await payloads(s.db);
    expect(items).toHaveLength(1);
    expect(items[0]!.kind).toBe('entryCreate');
    expect(items[0]!.p).toEqual({
      op: 'create',
      id: e.id,
      busId: s.busA.id,
      officerId: s.off.id,
      tickets: 42,
      amountPaise: 1260000,
      deviceCreatedAt: '2026-12-03T04:30:00.000Z',
    });
  });

  it('business date follows IST, not UTC', async () => {
    const s = await setup('2026-12-03T19:00:00Z'); // 00:30 IST on the 4th
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 100 });
    expect(e.businessDate).toBe('2026-12-04');
  });

  it('bounds: tickets and amount', async () => {
    const s = await setup();
    const base = { busId: s.busA.id, officerId: s.off.id };
    const mk = (tickets: number, amountPaise: number) => s.entries.create({ ...base, tickets, amountPaise });
    await expect(mk(0, 0)).resolves.toBeDefined();
    await expect(mk(MAX_TICKETS, MAX_AMOUNT_PAISE)).resolves.toBeDefined();
    expect(await field(mk(-1, 0))).toBe('tickets');
    expect(await field(mk(MAX_TICKETS + 1, 0))).toBe('tickets');
    expect(await field(mk(1.5, 0))).toBe('tickets');
    expect(await field(mk(NaN, 0))).toBe('tickets');
    expect(await field(mk(1, -1))).toBe('amountPaise');
    expect(await field(mk(1, MAX_AMOUNT_PAISE + 1))).toBe('amountPaise');
    expect(await field(mk(1, 10.5))).toBe('amountPaise');
    expect(await field(mk(1, Number.MAX_SAFE_INTEGER + 2))).toBe('amountPaise');
    expect(await payloads(s.db)).toHaveLength(2);
  });

  it('rejects an unknown bus or officer', async () => {
    const s = await setup();
    expect(await field(s.entries.create({ busId: 'nope', officerId: s.off.id, tickets: 1, amountPaise: 1 }))).toBe('busId');
    expect(await field(s.entries.create({ busId: s.busA.id, officerId: 'nope', tickets: 1, amountPaise: 1 }))).toBe('officerId');
  });

  it('entryRepo.create writes row and outbox atomically (rolls back together when the outbox insert fails)', async () => {
    const s = await setup();
    s.db.outbox.hook('creating', () => {
      throw new Error('boom');
    });
    await expect(
      s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 100 }),
    ).rejects.toThrow(/boom/);
    expect((await s.entries.getDay('2026-12-03')).entries).toHaveLength(0);
    expect(await s.db.entries.count()).toBe(0);
  });

  it('seq is strictly increasing across concurrent adds', async () => {
    const s = await setup();
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: i, amountPaise: i }),
      ),
    );
    const seqs = (await s.db.outbox.toArray()).map((r) => r.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

describe('entryRepo.update', () => {
  it('sends only changed fields and updates the snapshot when the bus changes', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    await clearOutbox(s.db);
    s.clock.advanceMs(60_000);
    const u = await s.entries.update(e.id, { busId: s.busB.id, tickets: 10, amountPaise: 2000 }, s.off.id);
    expect(u).toMatchObject({ busId: s.busB.id, regNoSnapshot: 'BR06C7781', busTypeSnapshot: 1, amountPaise: 2000, syncState: 'pending' });
    const items = await payloads(s.db);
    expect(items).toHaveLength(1);
    expect(items[0]!.kind).toBe('entryUpdate');
    expect(items[0]!.id).toBe(items[0]!.p.opId);
    expect(items[0]!.p).toEqual({
      op: 'update',
      opId: items[0]!.id,
      id: e.id,
      officerId: s.off.id,
      busId: s.busB.id,
      amountPaise: 2000,
    });
  });

  it('with nothing changed is a no-op without an outbox item', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    await clearOutbox(s.db);
    const u = await s.entries.update(e.id, { busId: s.busA.id, tickets: 10 }, s.off.id);
    expect(u).toEqual(e);
    await s.entries.update(e.id, {}, s.off.id);
    expect(await payloads(s.db)).toHaveLength(0);
  });

  it('update_on_yesterdays_entry_throws_DayLockedError', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    s.clock.set('2026-12-03T19:00:00Z'); // past IST midnight
    await expect(s.entries.update(e.id, { tickets: 11 }, s.off.id)).rejects.toBeInstanceOf(DayLockedError);
    await expect(s.entries.voidEntry(e.id, 'dup', s.off.id)).rejects.toBeInstanceOf(DayLockedError);
    expect(await payloads(s.db)).toHaveLength(1);
  });

  it('bounds apply to changed fields', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    expect(await field(s.entries.update(e.id, { tickets: MAX_TICKETS + 1 }, s.off.id))).toBe('tickets');
    expect(await field(s.entries.update(e.id, { amountPaise: -5 }, s.off.id))).toBe('amountPaise');
    expect(await field(s.entries.update(e.id, { busId: 'nope' }, s.off.id))).toBe('busId');
  });

  it('on a voided entry with changes throws ValidationError', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    await s.entries.voidEntry(e.id, 'dup', s.off.id);
    await expect(s.entries.update(e.id, { tickets: 11 }, s.off.id)).rejects.toBeInstanceOf(ValidationError);
  });

  it('throws for an unknown entry', async () => {
    const s = await setup();
    await expect(s.entries.update('nope', { tickets: 1 }, s.off.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(s.entries.voidEntry('nope', 'x', s.off.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('entryRepo.voidEntry', () => {
  it('voids with a trimmed reason and queues the contract payload', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    await clearOutbox(s.db);
    const v = await s.entries.voidEntry(e.id, '  Entered twice ', s.off.id);
    expect(v).toMatchObject({ isVoided: true, voidReason: 'Entered twice', syncState: 'pending' });
    const items = await payloads(s.db);
    expect(items).toHaveLength(1);
    expect(items[0]!.kind).toBe('entryVoid');
    expect(items[0]!.p).toEqual({ op: 'void', opId: items[0]!.id, id: e.id, officerId: s.off.id, voidReason: 'Entered twice' });
  });

  it('void_with_empty_reason_throws', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    expect(await field(s.entries.voidEntry(e.id, '   ', s.off.id))).toBe('reason');
    expect(await field(s.entries.voidEntry(e.id, 'x'.repeat(MAX_REASON + 1), s.off.id))).toBe('reason');
    expect(await field(s.entries.voidEntry(e.id, 'a\u0000b', s.off.id))).toBe('reason');
    await expect(s.entries.voidEntry(e.id, 'x'.repeat(MAX_REASON), s.off.id)).resolves.toBeDefined();
  });

  it('on an already voided entry is a no-op', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    await s.entries.voidEntry(e.id, 'first', s.off.id);
    const before = (await payloads(s.db)).length;
    const again = await s.entries.voidEntry(e.id, 'second', s.off.id);
    expect(again.voidReason).toBe('first');
    expect(await payloads(s.db)).toHaveLength(before);
  });
});

describe('entryRepo.getDay', () => {
  it('day_totals_leave_out_voided_entries', async () => {
    const s = await setup();
    await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 10, amountPaise: 1000 });
    s.clock.advanceMs(1000);
    const b = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 5, amountPaise: 500 });
    s.clock.advanceMs(1000);
    await s.entries.create({ busId: s.busB.id, officerId: s.off.id, tickets: 1, amountPaise: 99 });
    await s.entries.voidEntry(b.id, 'dup', s.off.id);
    const day = await s.entries.getDay('2026-12-03');
    expect(day.entries).toHaveLength(3); // voided still listed
    expect(day.entryCount).toBe(2);
    expect(day.tickets).toBe(11);
    expect(day.amountPaise).toBe(1099);
    expect(day.entries.find((x) => x.id === b.id)?.isVoided).toBe(true);
    expect(day.byBus.map((x) => x.busId)).toEqual([s.busA.id, s.busB.id]);
  });

  it('lists newest first by device time', async () => {
    const s = await setup();
    const a = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 1 });
    s.clock.advanceMs(1000);
    const b = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 1 });
    expect((await s.entries.getDay('2026-12-03')).entries.map((x) => x.id)).toEqual([b.id, a.id]);
  });

  it('by_bus_totals_group_and_sum', async () => {
    const s = await setup();
    const mk = (busId: string, tickets: number, amountPaise: number) =>
      s.entries.create({ busId, officerId: s.off.id, tickets, amountPaise });
    await mk(s.busA.id, 10, 1000);
    await mk(s.busB.id, 7, 5000);
    await mk(s.busA.id, 5, 500);
    const voided = await mk(s.busB.id, 100, 100000);
    await s.entries.voidEntry(voided.id, 'wrong', s.off.id);
    const { byBus } = await s.entries.getDay('2026-12-03');
    expect(byBus).toEqual([
      { busId: s.busB.id, regNo: 'BR06C7781', busType: 1, entryCount: 1, tickets: 7, amountPaise: 5000 },
      { busId: s.busA.id, regNo: 'JH01AB1234', busType: 2, entryCount: 2, tickets: 15, amountPaise: 1500 },
    ]);
  });

  it('byShift: the stored shift, or the device time for a row an older tab wrote without one', async () => {
    const s = await setup(); // 10:00 IST
    const a = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 100 });
    const b = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 200 });
    await s.db.entries.update(a.id, { shift: 'evening' }); // as the server filed it
    await s.db.entries.update(b.id, { shift: undefined as never }); // written by a stale tab
    const { byShift } = await s.entries.getDay('2026-12-03');
    expect(byShift).toEqual([
      { shift: 'morning', entryCount: 1, amountPaise: 200 },
      { shift: 'evening', entryCount: 1, amountPaise: 100 },
    ]);
  });

  it('only returns the requested date', async () => {
    const s = await setup();
    await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 1 });
    const day = await s.entries.getDay('2026-12-02');
    expect(day).toEqual({
      entries: [],
      entryCount: 0,
      tickets: 0,
      amountPaise: 0,
      byBus: [],
      byShift: [
        { shift: 'morning', entryCount: 0, amountPaise: 0 },
        { shift: 'evening', entryCount: 0, amountPaise: 0 },
      ],
    });
  });
});

describe('a bus or officer merged by the server while a form holds its old id', () => {
  const SERVER_BUS = '0193a000-0000-7000-8000-00000000b001';
  const SERVER_OFFICER = '0193a000-0000-7000-8000-00000000f001';

  it('create resolves the old ids to the canonical ones and saves', async () => {
    const s = await setup();
    await createOutbox(s.db).remapId(s.busA.id, SERVER_BUS); // the push merged both into rows the server knows
    await createOutbox(s.db).remapId(s.off.id, SERVER_OFFICER);

    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 3, amountPaise: 300 });

    expect(e).toMatchObject({ busId: SERVER_BUS, officerId: SERVER_OFFICER, regNoSnapshot: 'JH01AB1234' });
    const [item] = await payloads(s.db);
    expect(item!.p).toMatchObject({ busId: SERVER_BUS, officerId: SERVER_OFFICER });
  });

  it('also when the canonical row already existed and the local one was dropped', async () => {
    const s = await setup();
    const other = await s.buses.add('JH09ZZ0001', BusType.Interstate);
    await createOutbox(s.db).remapId(s.busA.id, other.id); // local row deleted, other.id is the canonical row
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 100 });
    expect(e.busId).toBe(other.id);
  });

  it('follows a chain of merges', async () => {
    const s = await setup();
    await createOutbox(s.db).remapId(s.busA.id, 'mid-id');
    await createOutbox(s.db).remapId('mid-id', SERVER_BUS);
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 100 });
    expect(e.busId).toBe(SERVER_BUS);
  });

  it('update and void accept the old ids; picking the same bus by its old id changes nothing', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 3, amountPaise: 300 });
    await clearOutbox(s.db);
    await createOutbox(s.db).remapId(s.busA.id, SERVER_BUS);
    await createOutbox(s.db).remapId(s.busB.id, 'server-bus-b');
    await createOutbox(s.db).remapId(s.off.id, SERVER_OFFICER);

    await s.entries.update(e.id, { busId: s.busA.id }, s.off.id);
    expect(await payloads(s.db)).toEqual([]);

    const moved = await s.entries.update(e.id, { busId: s.busB.id }, s.off.id);
    expect(moved).toMatchObject({ busId: 'server-bus-b', regNoSnapshot: 'BR06C7781' });
    const [upd] = await payloads(s.db);
    expect(upd!.p).toMatchObject({ busId: 'server-bus-b', officerId: SERVER_OFFICER });

    await s.entries.voidEntry(e.id, 'wrong bus', s.off.id);
    const voids = (await payloads(s.db)).filter((x) => x.kind === 'entryVoid');
    expect(voids[0]!.p).toMatchObject({ officerId: SERVER_OFFICER });
  });

  it('an id that was never known is still refused', async () => {
    const s = await setup();
    expect(await field(s.entries.create({ busId: 'nope', officerId: s.off.id, tickets: 1, amountPaise: 1 }))).toBe('busId');
  });
});


describe('entryRepo extras', () => {
  it('update and void get fresh opIds', async () => {
    const s = await setup();
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 100 });
    await clearOutbox(s.db);
    await s.entries.update(e.id, { tickets: 2 }, s.off.id);
    await s.entries.update(e.id, { tickets: 3 }, s.off.id);
    await s.entries.voidEntry(e.id, 'dup', s.off.id);
    const rows = await pending(s.db);
    expect(rows.map((r) => r.kind)).toEqual(['entryUpdate', 'entryUpdate', 'entryVoid']);
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
    for (const r of rows) expect((JSON.parse(r.payloadJson) as { opId: string }).opId).toBe(r.id);
  });

  it('day view totals exclude voided and include pending', async () => {
    const s = await setup();
    const a = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 4, amountPaise: 400 });
    const b = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 6, amountPaise: 600 });
    await s.entries.voidEntry(b.id, 'dup', s.off.id);
    await s.db.entries.update(a.id, { syncState: 'synced' });
    await s.entries.create({ busId: s.busB.id, officerId: s.off.id, tickets: 1, amountPaise: 50 });
    const day = await s.entries.getDay('2026-12-03');
    expect(day.entries).toHaveLength(3);
    expect(day).toMatchObject({ entryCount: 2, tickets: 5, amountPaise: 450 });
    expect(day.entries.filter((e) => e.syncState === 'pending')).toHaveLength(2);
  });

  it('edit refused after the business date', async () => {
    const s = await setup('2026-12-02T10:00:00Z');
    const e = await s.entries.create({ busId: s.busA.id, officerId: s.off.id, tickets: 1, amountPaise: 100 });
    expect(e.businessDate).toBe('2026-12-02');
    s.clock.set('2026-12-03T10:00:00Z');
    await expect(s.entries.update(e.id, { tickets: 2 }, s.off.id)).rejects.toBeInstanceOf(DayLockedError);
    expect((await s.entries.get(e.id))?.tickets).toBe(1);
  });
});

describe('persistence', () => {
  it('data_survives_closing_and_reopening_the_database', async () => {
    const name = `persist-${Date.now()}`;
    const clock = fakeClock(NOON_IST);
    const first = openDb(name);
    const bus = await createBusRepo(first, clock.now).add('JH01AB1234', BusType.Interstate);
    const off = await createOfficerRepo(first, clock.now).add('Rakesh');
    const e = await createEntryRepo(first, clock.now).create({ busId: bus.id, officerId: off.id, tickets: 3, amountPaise: 300 });
    first.close();

    const second = openDb(name);
    try {
      const day = await createEntryRepo(second, clock.now).getDay('2026-12-03');
      expect(day.entryCount).toBe(1);
      expect(day.amountPaise).toBe(300);
      expect(day.entries[0]).toMatchObject({ id: e.id, syncState: 'pending' });
      const kinds = (await pending(second)).map((r) => r.kind);
      expect(kinds).toEqual(['bus', 'officer', 'entryCreate']);
    } finally {
      second.close();
      await second.delete();
    }
  });
});
