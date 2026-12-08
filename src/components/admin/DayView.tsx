import { t } from 'i18next';
import { useCallback, type ReactNode } from 'react';
import { TotalsCard } from '@/components/TotalsCard';
import type { DayRecord } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { AdminEntryList } from './AdminEntryList';
import { useAdminDate } from './adminDate';
import { DayShell } from './DayShell';
import { DayTable } from './DayTable';
import { LoadGate } from './LoadGate';
import { useDesktop } from '@/state/useDesktop';

/**
 * One IST day of the server's record. Below 960px: totals and rows. From 960px: the table, and with
 * `side` (the correction panel) a second column beside it.
 */
export function DayView({ selectedId, side }: { selectedId?: string; side?: (day: DayRecord, refresh: () => void) => ReactNode }) {
  const { date } = useAdminDate();
  const desktop = useDesktop();
  const repo = useAdminRepo();
  const load = useCallback(() => repo.dayRecord(date), [repo, date]);
  const { state, reload, refresh } = useAdminLoad(load);

  return (
    <DayShell module="entries">
      <LoadGate state={state} onRetry={reload}>
        {(day) =>
          desktop ? (
            <div className={side ? 'app-split' : undefined}>
              <DayTable day={day} selectedId={selectedId} />
              {side && <aside className="app-split__side app-stack" aria-label={t('admin.entry.title')}>{side(day, refresh)}</aside>}
            </div>
          ) : (
            <>
              <TotalsCard view={day.totals} />
              <AdminEntryList entries={day.entries} date={date} />
            </>
          )
        }
      </LoadGate>
    </DayShell>
  );
}
