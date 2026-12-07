import { describe, expect, it } from 'vitest';
import { BusType } from '@/core/busType';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import { createBusRepo } from '@/repos/busRepo';
import { createEntryRepo } from '@/repos/entryRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { createOutbox } from '@/sync/outbox';
import { openTestDb } from '../helpers/testDb';

function setup() {
  const db = openTestDb();
  return { db, outbox: createOutbox(db) };
}

const idOf = (r: { payloadJson: string }) => (JSON.parse(r.payloadJson) as { id: string }).id;

describe('outbox', () => {
  it('keeps enqueue order and honours the limit', async () => {
    const { outbox } = setup();
    for (let i = 0; i < 5; i++) await outbox.enqueue('bus', { id: `b${i}` });
    const first = await outbox.pending(3);
    expect(first.map(idOf)).toEqual(['b0', 'b1', 'b2']);
    expect(await outbox.count()).toBe(5);
  });

  it('uses payload opId as the row id, else a new id', async () => {
    const { outbox } = setup();
    await outbox.enqueue('entryVoid', { op: 'void', opId: 'op-1', id: 'e1' });
    await outbox.enqueue('bus', { id: 'b1' });
    const rows = await outbox.pending(10);
    expect(rows[0]!.id).toBe('op-1');
    expect(rows[1]!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows[1]!.attempts).toBe(0);
  });

  it('keeps order after earlier rows are removed', async () => {
    const { outbox } = setup();
    for (let i = 0; i < 4; i++) await outbox.enqueue('bus', { id: `b${i}` });
    const rows = await outbox.pending(10);
    await outbox.remove([rows[0]!.id, rows[3]!.id]);
    await outbox.enqueue('bus', { id: 'b4' });
    expect((await outbox.pending(10)).map(idOf)).toEqual(['b1', 'b2', 'b4']);
  });

  it('remove with no ids does nothing', async () => {
    const { outbox } = setup();
    await outbox.enqueue('bus', { id: 'b1' });
    await outbox.remove([]);
    expect(await outbox.pending(10)).toHaveLength(1);
  });

  it('noteFailure counts an attempt and keeps the last error on the given rows only', async () => {
    const { outbox } = setup();
    await outbox.enqueue('bus', { id: 'b1' });
    await outbox.enqueue('bus', { id: 'b2' });
    const [a] = await outbox.pending(10);
    await outbox.noteFailure([a!.id], 'NETWORK');
    await outbox.noteFailure([a!.id], 'RETRY');
    expect((await outbox.pending(10)).map((r) => [r.attempts, r.lastError])).toEqual([
      [2, 'RETRY'],
      [0, null],
    ]);
  });

  it('remapId rewrites bus rows, entries and pending payloads', async () => {
    const { db, outbox } = setup();
    const bus = await createBusRepo(db).add('JH01AB1234', BusType.Interstate);
    const off = await createOfficerRepo(db).add('Rakesh');
    const entries = createEntryRepo(db);
    const e = await entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    await outbox.remapId(bus.id, 'canon-bus');
    await outbox.remapId(off.id, 'canon-off');
    const rows = await outbox.pending(10);
    const payloads = rows.map((r) => JSON.parse(r.payloadJson) as Record<string, unknown>);
    expect(payloads.find((p) => p.regNo)?.id).toBe('canon-bus');
    expect(payloads.find((p) => p.name)?.id).toBe('canon-off');
    const create = payloads.find((p) => p.op === 'create');
    expect(create).toMatchObject({ id: e.id, busId: 'canon-bus', officerId: 'canon-off' });
    const day = await entries.getDay(e.businessDate);
    expect(day.entries[0]).toMatchObject({ busId: 'canon-bus', officerId: 'canon-off' });
    expect(await db.buses.get('canon-bus')).toMatchObject({ regKey: 'JH01AB1234', createdAt: bus.createdAt });
    expect(await db.buses.get(bus.id)).toBeUndefined();
  });

  it('remapId drops the local row when the canonical one is already present', async () => {
    const { db, outbox } = setup();
    const buses = createBusRepo(db);
    const a = await buses.add('JH01AB1234', BusType.Interstate);
    await db.buses.add({
      id: 'canon',
      regNo: 'JH 01 AB 1234',
      regKey: 'JH01AB1234X',
      busType: 2,
      isActive: false,
      createdAt: 'x',
      updatedAt: 'x',
    });
    await outbox.remapId(a.id, 'canon');
    expect((await buses.search('')).map((b) => b.id)).toEqual(['canon']);
  });

  it('remapId moves the duty officer and every alias that pointed at the old id', async () => {
    const { db, outbox } = setup();
    await db.officers.add({ id: 'o-old', name: 'R', nameKey: 'r', isActive: true, createdAt: 'x' });
    await db.kv.bulkPut([
      { key: DUTY_OFFICER_KEY, value: 'o-old' },
      { key: 'idAlias:o-older', value: 'o-old' },
    ]);
    await outbox.remapId('o-old', 'o-new');
    const kv = Object.fromEntries((await db.kv.toArray()).map((r) => [r.key, r.value]));
    expect(kv).toMatchObject({ [DUTY_OFFICER_KEY]: 'o-new', 'idAlias:o-older': 'o-new', 'idAlias:o-old': 'o-new' });
    expect((await db.officers.toArray()).map((o) => o.id)).toEqual(['o-new']);
  });

  it('remapId to the same id changes nothing', async () => {
    const { db, outbox } = setup();
    await db.officers.add({ id: 'o1', name: 'R', nameKey: 'r', isActive: true, createdAt: 'x' });
    await outbox.remapId('o1', 'o1');
    expect(await db.kv.count()).toBe(0);
    expect(await db.officers.count()).toBe(1);
  });
});
