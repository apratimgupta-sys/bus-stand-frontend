import { t } from 'i18next';
import { useCallback, useId, type ReactNode } from 'react';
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
  const titleId = useId();

  return (
    <DayShell module="entries">
      <section className="ds-section" aria-labelledby={titleId}>
        <div className="ds-section__head">
          <h2 id={titleId} className="ds-section__title">
            {t('admin.entriesTitle')}
          </h2>
        </div>
        <LoadGate state={state} onRetry={reload}>
          {(day) =>
            desktop ? (
              side ? (
                <div className="ds-split">
                  <DayTable day={day} selectedId={selectedId} compact />
                  <aside className="ds-split__side ds-stack" aria-label={t('admin.entry.title')}>
                    {side(day, refresh)}
                  </aside>
                </div>
              ) : (
                <DayTable day={day} selectedId={selectedId} />
              )
            ) : (
              <>
                <TotalsCard view={day.totals} />
                <AdminEntryList entries={day.entries} date={date} />
              </>
            )
          }
        </LoadGate>
      </section>
    </DayShell>
  );
}
