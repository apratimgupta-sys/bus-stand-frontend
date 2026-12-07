import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/core/errors';
import { createOfficerRepo } from '@/repos/officerRepo';
import { clearOutbox, openTestDb, pending } from '../helpers/testDb';

function setup() {
  const db = openTestDb();
  return { db, officers: createOfficerRepo(db) };
}

describe('officerRepo', () => {
  it('adds an officer and queues one outbox item with the contract shape', async () => {
    const { db, officers } = setup();
    const o = await officers.add('  Rakesh Kumar ');
    expect(o.name).toBe('Rakesh Kumar');
    expect(o.nameKey).toBe('rakesh kumar');
    const items = await pending(db);
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe('officer');
    expect(JSON.parse(items[0]!.payloadJson)).toEqual({ id: o.id, name: 'Rakesh Kumar', createdAt: o.createdAt });
  });

  it('dedupes on name key', async () => {
    const { db, officers } = setup();
    const a = await officers.add('Rakesh Kumar');
    const b = await officers.add('  rakesh   KUMAR');
    expect(b.id).toBe(a.id);
    expect(await pending(db)).toHaveLength(1);
  });

  it('listActive is sorted by name and skips inactive officers', async () => {
    const { db, officers } = setup();
    await officers.add('Zoya');
    await officers.add('Anil');
    await officers.add('Mohan');
    await db.officers.where('nameKey').equals('mohan').modify({ isActive: false });
    expect((await officers.listActive()).map((o) => o.name)).toEqual(['Anil', 'Zoya']);
  });

  it('listActive sorts case-insensitively', async () => {
    const { officers } = setup();
    await officers.add('bina');
    await officers.add('Anil');
    await officers.add('Chandra');
    expect((await officers.listActive()).map((o) => o.name)).toEqual(['Anil', 'bina', 'Chandra']);
  });

  it('rejects empty and over-long names', async () => {
    const { officers } = setup();
    await expect(officers.add('  ')).rejects.toBeInstanceOf(ValidationError);
    await expect(officers.add('x'.repeat(81))).rejects.toMatchObject({ field: 'name' });
    await expect(officers.add('x'.repeat(80))).resolves.toBeDefined();
    await expect(officers.add('Ra\u0000kesh')).rejects.toMatchObject({ field: 'name' });
  });

  it('re-adding an inactive name reactivates it and queues a create under a new id', async () => {
    const { db, officers } = setup();
    const first = await officers.add('Rakesh Kumar');
    await clearOutbox(db);
    await db.officers.update(first.id, { isActive: false });

    const again = await officers.add('  rakesh KUMAR ');

    expect(again).toMatchObject({ id: first.id, isActive: true });
    expect(await db.officers.toArray()).toEqual([expect.objectContaining({ id: first.id, isActive: true })]);
    const items = await pending(db);
    expect(items).toHaveLength(1);
    const payload = JSON.parse(items[0]!.payloadJson) as { id: string; name: string };
    expect(payload.id).not.toBe(first.id);
    expect(payload.name).toBe('rakesh KUMAR');
  });
});
