import { t } from 'i18next';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { AdminHeader } from '@/components/admin/AdminHeader';
import { AdminNotices } from '@/components/admin/AdminNotices';
import { dayPath } from '@/components/admin/DayShell';
import { LoadGate } from '@/components/admin/LoadGate';
import { PassDayView } from '@/components/admin/PassDayView';
import { PassEditor } from '@/components/admin/PassEditor';
import { useAdminDate } from '@/components/admin/adminDate';
import { dayMonthTime } from '@/core/display';
import type { AdminPass, AdminResult, PassDayRecord } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useDesktop } from '@/state/useDesktop';

/** The pass among a day's passes (the API has no single-pass read), or a notFound failure. */
const pick = (r: AdminResult<PassDayRecord>, id: string): AdminResult<AdminPass> => {
  if (!r.ok) return r;
  const pass = r.value.passes.find((p) => p.id === id);
  return pass ? { ok: true, value: pass } : { ok: false, failure: 'notFound' };
};

/** Phone: its own screen. Desktop: the day's table with the correction panel beside it. */
export default function CorrectPassScreen() {
  return useDesktop() ? <BesideTable /> : <OwnScreen />;
}

function BesideTable() {
  const { id = '' } = useParams();
  const { date } = useAdminDate();
  return (
    <PassDayView
      selectedId={id}
      side={(day, refresh) => {
        const pass = day.passes.find((p) => p.id === id);
        return (
          <>
            <div className="app-header-row">
              <h2 className="app-sectiontitle">{t('admin.pass.title')}</h2>
              <Link to={dayPath('pass', date)} className="ds-btn ds-btn--secondary ds-btn--sm">
                {t('admin.back')}
              </Link>
            </div>
            {pass ? <PassEditor pass={pass} date={date} onConflict={refresh} /> : <p className="ds-field__hint app-empty">{t('admin.pass.notFound')}</p>}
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
  const load = useCallback(async () => pick(await repo.passDay(date), id), [repo, date, id]);
  const { state, reload, refresh } = useAdminLoad(load);
  const pass = state.status === 'ready' ? state.data : null;
  const subtitle = pass ? t('admin.pass.subLine', { when: dayMonthTime(new Date(pass.deviceCreatedAt)), officer: pass.officerNameSnapshot }) : undefined;

  return (
    <main className="ds-root app-screen">
      <AdminHeader title={t('admin.pass.title')} subtitle={subtitle} backTo={dayPath('pass', date)} />
      <div className="app-wide app-body app-grow">
        <AdminNotices />
        {state.status === 'failed' && state.failure === 'notFound' ? (
          <p className="ds-field__hint app-empty">{t('admin.pass.notFound')}</p>
        ) : (
          <LoadGate state={state} onRetry={reload}>
            {(p) => <PassEditor pass={p} date={date} onConflict={refresh} />}
          </LoadGate>
        )}
      </div>
    </main>
  );
}
