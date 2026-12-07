import { ValidationError } from '@/core/errors';
import { newId } from '@/core/ids';
import { nameKey } from '@/core/keys';
import { MAX_NAME } from '@/core/limits';
import type { BusStandDb } from '@/db/client';
import { runTx } from '@/db/runTx';
import type { Officer } from '@/db/schema';
import { enqueue } from './outboxWrite';
import { checkText } from './validate';

export function createOfficerRepo(db: BusStandDb, now: () => Date = () => new Date()) {
  return {
    /** Adds an officer, or returns the one already on the device with the same name key (active or not). */
    async add(name: string): Promise<Officer> {
      const typed = checkText('name', name, MAX_NAME);
      const key = nameKey(typed);
      if (key.length === 0) throw new ValidationError('name');

      return runTx(db, [db.officers, db.outbox], async (tx) => {
        const existing = await db.officers.where('nameKey').equals(key).first();
        const at = now().toISOString();
        if (existing) {
          if (existing.isActive) return existing;
          // Typed again after being switched off: reactivate here, and queue a create under a fresh id.
          // The server merges it on the name key, reactivates the officer and answers with the existing id.
          await db.officers.update(existing.id, { isActive: true });
          await enqueue(tx, 'officer', { id: newId(), name: typed, createdAt: at }, now);
          return { ...existing, isActive: true };
        }
        const officer: Officer = { id: newId(), name: typed, nameKey: key, isActive: true, createdAt: at };
        await db.officers.add(officer);
        await enqueue(tx, 'officer', { id: officer.id, name: officer.name, createdAt: at }, now);
        return officer;
      });
    },

    async listActive(): Promise<Officer[]> {
      const rows = await db.officers.orderBy('nameKey').toArray();
      return rows.filter((o) => o.isActive);
    },
  };
}
