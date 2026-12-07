import { t } from 'i18next';
import { useCallback, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { InstallBanner } from '@/components/InstallBanner';
import { SignOutButton } from '@/components/SignOutButton';
import { TotalsCard } from '@/components/TotalsCard';
import { addDays } from '@/core/businessDate';
import type { DayRecord } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useDesktop } from '@/state/useDesktop';
import { AdminEntryList } from './AdminEntryList';
import { AdminHeader, DateRow } from './AdminHeader';
import { AdminNotices } from './AdminNotices';
import { useAdminDate } from './adminDate';
import { DayTable } from './DayTable';
import { LoadGate } from './LoadGate';
import { RejectedBanner } from './RejectedBanner';

/**
 * One IST day of the server's record. Below 960px: totals and rows. From 960px: the table, and with
 * `side` (the correction panel) a second column beside it.
 */
export function DayView({ selectedId, side }: { selectedId?: string; side?: (day: DayRecord, refresh: () => void) => ReactNode }) {
  const { date, today } = useAdminDate();
  const navigate = useNavigate();
  const desktop = useDesktop();
  const repo = useAdminRepo();
  const load = useCallback(() => repo.dayRecord(date), [repo, date]);
  const { state, reload, refresh } = useAdminLoad(load);
  const go = (d: string) => void navigate(`/admin?date=${d}`);

  return (
    <main className="ds-root app-screen">
      <AdminHeader
        title={t('admin.dailyRecord')}
        actions={
          <>
            <Link to="/admin/manage/buses" className="ds-btn ds-btn--on-dark ds-btn--sm">
              {t('admin.manageButton')}
            </Link>
            <SignOutButton className="ds-btn ds-btn--on-dark ds-btn--sm" />
          </>
        }
      >
        <DateRow date={date} isToday={date >= today} onPrev={() => go(addDays(date, -1))} onNext={() => go(addDays(date, 1))} />
      </AdminHeader>

      <div className="app-wide app-body app-grow">
        <InstallBanner />
        <AdminNotices />
        <RejectedBanner date={date} />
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
      </div>
    </main>
  );
}
