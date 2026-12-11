import { t } from 'i18next';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { AdminPage } from '@/components/admin/AdminPage';
import { AdminNotices } from '@/components/admin/AdminNotices';
import { DayView } from '@/components/admin/DayView';
import { EntryEditor } from '@/components/admin/EntryEditor';
import { LoadGate } from '@/components/admin/LoadGate';
import { useAdminDate } from '@/components/admin/adminDate';
import { dayMonthTime } from '@/core/display';
import type { AdminEntry, AdminResult, DayRecord } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useDesktop } from '@/state/useDesktop';

/** The entry among a day's entries (the API has no single-entry read), or a notFound failure. */
const pick = (r: AdminResult<DayRecord>, id: string): AdminResult<AdminEntry> => {
  if (!r.ok) return r;
  const entry = r.value.entries.find((e) => e.id === id);
  return entry ? { ok: true, value: entry } : { ok: false, failure: 'notFound' };
};

/** Nothing to correct: the record is not in that day's list. */
const NotFound = ({ text }: { text: string }) => (
  <div className="ds-empty">
    <p className="ds-empty__body">{text}</p>
  </div>
);

/** Phone: its own screen. Desktop: the day's table with the correction panel beside it. */
export default function CorrectEntryScreen() {
  return useDesktop() ? <BesideTable /> : <OwnScreen />;
}

function BesideTable() {
  const { id = '' } = useParams();
  const { date } = useAdminDate();
  return (
    <DayView
      selectedId={id}
      side={(day, refresh) => {
        const entry = day.entries.find((e) => e.id === id);
        return (
          <>
            <div className="ds-section__head">
              <h2 className="ds-section__title">{t('admin.entry.title')}</h2>
              <Link to={`/admin?date=${date}`} className="ds-btn ds-btn--secondary ds-btn--sm">
                {t('admin.back')}
              </Link>
            </div>
            {entry ? <EntryEditor entry={entry} date={date} onConflict={refresh} /> : <NotFound text={t('admin.entry.notFound')} />}
          </>
        );
      }}
    />
  );
}

function OwnScreen() {
  const { id = '' } = useParams();
  const { date } = useAdminDate();
  const repo = useAdminRepo();
  const load = useCallback(async () => pick(await repo.dayRecord(date), id), [repo, date, id]);
  const { state, reload, refresh } = useAdminLoad(load);
  const entry = state.status === 'ready' ? state.data : null;
  const subtitle = entry ? t('admin.entry.subLine', { when: dayMonthTime(new Date(entry.deviceCreatedAt)), officer: entry.officerNameSnapshot }) : undefined;

  return (
    <AdminPage title={t('admin.entry.title')} subtitle={subtitle} backTo={`/admin?date=${date}`} width="narrow">
      <div className="ds-stack">
        <AdminNotices />
      </div>
      {state.status === 'failed' && state.failure === 'notFound' ? (
        <NotFound text={t('admin.entry.notFound')} />
      ) : (
        <LoadGate state={state} onRetry={reload}>
          {(e) => (
            <div className="ds-stack">
              <EntryEditor entry={e} date={date} onConflict={refresh} />
            </div>
          )}
        </LoadGate>
      )}
    </AdminPage>
  );
}
