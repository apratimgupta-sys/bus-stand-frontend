import { t } from 'i18next';
import { useCallback, useId } from 'react';
import { useParams } from 'react-router';
import { TotalsCard } from '@/components/TotalsCard';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useDesktop } from '@/state/useDesktop';
import { AdminEntryList } from './AdminEntryList';
import { useAdminDate } from './adminDate';
import { DayShell, useCloseToList } from './DayShell';
import { DayTable } from './DayTable';
import { EntryEditor } from './EntryEditor';
import { LoadGate } from './LoadGate';
import { NotFoundDialog } from './NotFoundDialog';

/**
 * One IST day of the server's record. Below 960px: totals and rows. From 960px: the table, full width. At
 * `/admin/entry/:id` the correction of that entry is open in a dialog over the list.
 */
export function DayView() {
  const { date } = useAdminDate();
  const { id } = useParams();
  const desktop = useDesktop();
  const repo = useAdminRepo();
  const load = useCallback(() => repo.dayRecord(date), [repo, date]);
  const { state, reload, refresh } = useAdminLoad(load);
  const close = useCloseToList(`/admin?date=${date}`);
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
          {(day) => {
            const entry = id ? day.entries.find((e) => e.id === id) : undefined;
            return (
              <>
                {desktop ? (
                  <DayTable day={day} selectedId={id} />
                ) : (
                  <>
                    <TotalsCard view={day.totals} />
                    <AdminEntryList entries={day.entries} date={date} />
                  </>
                )}
                {id &&
                  (entry ? (
                    <EntryEditor key={entry.id} entry={entry} onClose={close} onChanged={refresh} onConflict={refresh} />
                  ) : (
                    <NotFoundDialog title={t('admin.entry.title')} text={t('admin.entry.notFound')} onClose={close} />
                  ))}
              </>
            );
          }}
        </LoadGate>
      </section>
    </DayShell>
  );
}
