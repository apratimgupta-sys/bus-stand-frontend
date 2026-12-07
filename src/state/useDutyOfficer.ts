import { useEffect, useState } from 'react';
import type { createDutyRepo } from '@/repos/dutyRepo';
import type { Officer } from '@/db/schema';
import { onSyncRunComplete } from '@/sync/syncScheduler';

/**
 * The officer on duty: `undefined` until read, `null` when nobody valid is on duty. Read again after
 * every sync run, since a pull can switch an officer off.
 */
export function useDutyOfficer(duty: ReturnType<typeof createDutyRepo>): Officer | null | undefined {
  const [officer, setOfficer] = useState<Officer | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => {
      duty
        .current()
        .catch(() => null)
        .then((o) => {
          if (live) setOfficer(o);
        });
    };
    read();
    const off = onSyncRunComplete(read);
    return () => {
      live = false;
      off();
    };
  }, [duty]);
  return officer;
}
