import { describe, expect, it } from 'vitest';
import { NotFoundError } from '@/core/errors';
import { openDb } from '@/db/client';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import { createDutyRepo } from '@/repos/dutyRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { openTestDb } from '../helpers/testDb';

function setup() {
  const db = openTestDb();
  return { db, duty: createDutyRepo(db), officers: createOfficerRepo(db) };
}

describe('dutyRepo', () => {
  it('has nobody on duty at first', async () => {
    const { duty } = setup();
    expect(await duty.current()).toBeNull();
  });

  it('remembers the officer under the shared kv key', async () => {
    const { db, duty, officers: repo } = setup();
    const o = await repo.add('Rakesh Kumar');
    await duty.set(o.id);
    expect((await duty.current())?.id).toBe(o.id);
    expect((await db.kv.get(DUTY_OFFICER_KEY))?.value).toBe(o.id);
  });

  it('chosen_officer_survives_app_restart', async () => {
    const name = `duty-restart-${Date.now()}`;
    const first = openDb(name);
    const o = await createOfficerRepo(first).add('Rakesh Kumar');
    await createDutyRepo(first).set(o.id);
    first.close();

    const second = openDb(name);
    expect((await createDutyRepo(second).current())?.name).toBe('Rakesh Kumar');
    second.close();
    await second.delete();
  });

  it('is null when the stored officer was deactivated or no longer exists', async () => {
    const { db, duty, officers: repo } = setup();
    const o = await repo.add('Rakesh Kumar');
    await duty.set(o.id);
    await db.officers.update(o.id, { isActive: false });
    expect(await duty.current()).toBeNull();
    await db.officers.delete(o.id);
    expect(await duty.current()).toBeNull();
  });

  it('refuses an unknown or inactive officer', async () => {
    const { db, duty, officers: repo } = setup();
    await expect(duty.set('nope')).rejects.toBeInstanceOf(NotFoundError);
    const o = await repo.add('Rakesh Kumar');
    await db.officers.update(o.id, { isActive: false });
    await expect(duty.set(o.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await duty.current()).toBeNull();
  });

  it('tells onChange when the officer on duty changes', async () => {
    const { db, officers: repo } = setup();
    const seen: Array<string | null> = [];
    const duty = createDutyRepo(db, (o) => seen.push(o?.name ?? null));
    await duty.set((await repo.add('Asha')).id);
    await duty.set((await repo.add('Bimal')).id);
    expect(seen).toEqual(['Asha', 'Bimal']);
  });
});
