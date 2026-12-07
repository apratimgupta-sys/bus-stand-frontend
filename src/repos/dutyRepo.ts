import { NotFoundError } from '@/core/errors';
import type { BusStandDb } from '@/db/client';
import { runTx } from '@/db/runTx';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import type { Officer } from '@/db/schema';

/** `onChange` is told when an officer is put on duty or taken off (the UI keeps its copy fresh). */
export function createDutyRepo(db: BusStandDb, onChange?: (officer: Officer | null) => void) {
  return {
    /** The officer on duty, or null when none is set or the stored officer is missing or inactive. */
    async current(): Promise<Officer | null> {
      const row = await db.kv.get(DUTY_OFFICER_KEY);
      if (!row) return null;
      const officer = await db.officers.get(row.value);
      return officer?.isActive ? officer : null;
    },

    /** Puts an active officer on duty; every entry is stamped with them until this changes. */
    async set(officerId: string): Promise<Officer> {
      const officer = await runTx(db, [db.kv, db.officers], async () => {
        const o = await db.officers.get(officerId);
        if (!o || !o.isActive) throw new NotFoundError('officer', officerId);
        await db.kv.put({ key: DUTY_OFFICER_KEY, value: o.id });
        return o;
      });
      onChange?.(officer);
      return officer;
    },
  };
}
