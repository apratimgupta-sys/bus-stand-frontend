import { t } from 'i18next';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { TICKET_ENTRIES_ENABLED } from '@/config/features';
import { InstallBanner } from '@/components/InstallBanner';
import { ModuleSwitch, type Module } from '@/components/ModuleSwitch';
import { SignOutButton } from '@/components/SignOutButton';
import { addDays } from '@/core/businessDate';
import { AdminHeader, DateRow } from './AdminHeader';
import { AdminNotices } from './AdminNotices';
import { useAdminDate } from './adminDate';
import { RejectedBanner } from './RejectedBanner';
import { ShiftSummary } from './ShiftSummary';

const RefreshShifts = createContext<() => void>(() => {});

/** Reloads the shift summary of the Daily record on screen (a no-op where there is none). Call it after any change to records. */
export const useRefreshShifts = (): (() => void) => useContext(RefreshShifts);

/** `/admin` for Ticket Entries, `/admin/passes` for Vehicle Pass, each with the day (and the pass filter). */
export const dayPath = (module: Module, date: string, extra = ''): string => `${module === 'pass' ? '/admin/passes' : '/admin'}?date=${date}${extra}`;

/**
 * What both Daily record views share: header with the day, the module switch, the notices and the shift
 * summary (which spans both modules). `extra` is kept in the link when the day or module changes.
 */
export function DayShell({ module, extra = '', children }: { module: Module; extra?: string; children: ReactNode }) {
  const { date, today } = useAdminDate();
  const navigate = useNavigate();
  const [shiftsVersion, setShiftsVersion] = useState(0);
  const refreshShifts = useCallback(() => setShiftsVersion((n) => n + 1), []);
  const go = (d: string) => void navigate(dayPath(module, d, extra));
  return (
    <main className="ds-root app-screen">
      <AdminHeader
        title={t('admin.dailyRecord')}
        actions={
          <>
            <Link to="/settings" className="ds-btn ds-btn--on-dark ds-btn--sm">
              {t('admin.settingsLink')}
            </Link>
            <Link to={TICKET_ENTRIES_ENABLED ? '/admin/manage/buses' : '/admin/manage/vehicles'} className="ds-btn ds-btn--on-dark ds-btn--sm">
              {t('admin.manageButton')}
            </Link>
            <SignOutButton className="ds-btn ds-btn--on-dark ds-btn--sm" />
          </>
        }
      >
        <DateRow date={date} isToday={date >= today} onPrev={() => go(addDays(date, -1))} onNext={() => go(addDays(date, 1))} />
      </AdminHeader>

      <div className="app-wide app-body app-grow">
        {TICKET_ENTRIES_ENABLED && <ModuleSwitch current={module} to={{ entries: dayPath('entries', date), pass: dayPath('pass', date) }} />}
        <InstallBanner />
        <AdminNotices />
        <RejectedBanner date={date} />
        <ShiftSummary date={date} today={today} version={shiftsVersion} />
        <RefreshShifts.Provider value={refreshShifts}>{children}</RefreshShifts.Provider>
      </div>
    </main>
  );
}
