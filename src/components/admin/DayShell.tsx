import { t } from 'i18next';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { TICKET_ENTRIES_ENABLED } from '@/config/features';
import { InstallBanner } from '@/components/InstallBanner';
import { ModuleSwitch, type Module } from '@/components/ModuleSwitch';
import { SignOutButton } from '@/components/SignOutButton';
import { addDays } from '@/core/businessDate';
import { DateRow } from './AdminHeader';
import { AdminPage } from './AdminPage';
import { AdminNotices } from './AdminNotices';
import { useAdminDate } from './adminDate';
import { RejectedBanner } from './RejectedBanner';
import { NotifyProvider } from './Notify';
import { ShiftSummary } from './ShiftSummary';

const RefreshShifts = createContext<() => void>(() => {});

/** Reloads the shift summary of the Daily record on screen (a no-op where there is none). Call it after any change to records. */
export const useRefreshShifts = (): (() => void) => useContext(RefreshShifts);

/** `/admin` for Ticket Entries, `/admin/passes` for Vehicle Pass, each with the day (and the pass filter). */
export const dayPath = (module: Module, date: string, extra = ''): string => `${module === 'pass' ? '/admin/passes' : '/admin'}?date=${date}${extra}`;

/**
 * Closes the correction dialog of a Daily record view: back to the list the dialog was opened from (so the browser's
 * Back button and the dialog's own Cancel are the same step), or, when the page was opened on the dialog's own
 * address (a deep link), to the list.
 */
export function useCloseToList(listPath: string): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  return useCallback(() => {
    if (key !== 'default') void navigate(-1);
    else void navigate(listPath, { replace: true });
  }, [navigate, key, listPath]);
}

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
    <AdminPage
      title={t('admin.dailyRecord')}
      actions={
        <>
          <Link to="/settings" className="ds-btn ds-btn--on-dark ds-btn--sm">
            {t('admin.settingsLink')}
          </Link>
          <Link to={TICKET_ENTRIES_ENABLED ? '/admin/manage/buses' : '/admin/manage/vehicles'} className="ds-btn ds-btn--on-dark ds-btn--sm">
            {t('admin.manageButton')}
          </Link>
          <SignOutButton className="ds-btn--on-dark ds-btn--sm" />
        </>
      }
      header={<DateRow date={date} isToday={date >= today} onPrev={() => go(addDays(date, -1))} onNext={() => go(addDays(date, 1))} />}
    >
      <NotifyProvider>
        {TICKET_ENTRIES_ENABLED && <ModuleSwitch current={module} to={{ entries: dayPath('entries', date), pass: dayPath('pass', date) }} />}
        <div className="ds-stack">
          <InstallBanner />
          <AdminNotices />
          <RejectedBanner date={date} />
        </div>
        <ShiftSummary date={date} today={today} version={shiftsVersion} />
        <RefreshShifts.Provider value={refreshShifts}>{children}</RefreshShifts.Provider>
      </NotifyProvider>
    </AdminPage>
  );
}
