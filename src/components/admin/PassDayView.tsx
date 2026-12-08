import { t } from 'i18next';
import { useCallback, useId, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { PassTotals } from '@/components/PassTotals';
import type { PassDayRecord } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useDesktop } from '@/state/useDesktop';
import { useAdminDate } from './adminDate';
import { DayShell, dayPath } from './DayShell';
import { LoadGate } from './LoadGate';
import { AdminPassList, AdminPassTable } from './PassList';

/**
 * One IST day's vehicle passes. `?feeDiffers=true` shows only the passes whose fee is not the fee list's.
 * Below 960px: totals and rows. From 960px: the table, and with `side` (the correction panel) beside it.
 */
export function PassDayView({ selectedId, side }: { selectedId?: string; side?: (day: PassDayRecord, refresh: () => void) => ReactNode }) {
  const { date } = useAdminDate();
  const [params] = useSearchParams();
  const only = params.get('feeDiffers') === 'true';
  const navigate = useNavigate();
  const desktop = useDesktop();
  const repo = useAdminRepo();
  const load = useCallback(() => repo.passDay(date, only), [repo, date, only]);
  const { state, reload, refresh } = useAdminLoad(load);
  const filterId = useId();

  return (
    <DayShell module="pass" extra={only ? '&feeDiffers=true' : ''}>
      <label htmlFor={filterId} className="app-check">
        <input
          id={filterId}
          type="checkbox"
          checked={only}
          onChange={(e) => void navigate(dayPath('pass', date, e.target.checked ? '&feeDiffers=true' : ''), { replace: true })}
        />
        <span className="ds-label">{t('admin.pass.feeDiffersOnly')}</span>
      </label>
      <LoadGate state={state} onRetry={reload}>
        {(day) =>
          desktop ? (
            <div className={side ? 'app-split' : undefined}>
              <AdminPassTable passes={day.passes} totals={day.totals} date={date} filtered={only} selectedId={selectedId} />
              {side && <aside className="app-split__side app-stack" aria-label={t('admin.pass.title')}>{side(day, refresh)}</aside>}
            </div>
          ) : (
            <>
              <PassTotals totals={day.totals} />
              <AdminPassList passes={day.passes} date={date} filtered={only} />
            </>
          )
        }
      </LoadGate>
    </DayShell>
  );
}
