import { t } from 'i18next';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { AdminHeader } from '@/components/admin/AdminHeader';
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
            <div className="app-header-row">
              <h2 className="app-sectiontitle">{t('admin.entry.title')}</h2>
              <Link to={`/admin?date=${date}`} className="ds-btn ds-btn--secondary ds-btn--sm">
                {t('admin.back')}
              </Link>
            </div>
            {entry ? <EntryEditor entry={entry} date={date} onConflict={refresh} /> : <p className="ds-field__hint app-empty">{t('admin.entry.notFound')}</p>}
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
    <main className="ds-root app-screen">
      <AdminHeader title={t('admin.entry.title')} subtitle={subtitle} backTo={`/admin?date=${date}`} />
      <div className="app-wide app-body app-grow">
        <AdminNotices />
        {state.status === 'failed' && state.failure === 'notFound' ? (
          <p className="ds-field__hint app-empty">{t('admin.entry.notFound')}</p>
        ) : (
          <LoadGate state={state} onRetry={reload}>
            {(e) => <EntryEditor entry={e} date={date} onConflict={refresh} />}
          </LoadGate>
        )}
      </div>
    </main>
  );
}
