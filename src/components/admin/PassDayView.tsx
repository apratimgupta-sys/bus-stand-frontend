import { t } from 'i18next';
import { useCallback, useId } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { PassTotals } from '@/components/PassTotals';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useDesktop } from '@/state/useDesktop';
import { useAdminDate } from './adminDate';
import { DayShell, dayPath, useCloseToList } from './DayShell';
import { LoadGate } from './LoadGate';
import { NotFoundDialog } from './NotFoundDialog';
import { PassEditor } from './PassEditor';
import { AdminPassList, AdminPassTable } from './PassList';

/**
 * One IST day's vehicle passes. `?feeDiffers=true` shows only the passes whose fee is not the fee list's.
 * Below 960px: totals and rows. From 960px: the table, full width. At `/admin/pass/:id` the correction of that
 * pass is open in a dialog over the list; closing it (Cancel, Close, Escape, Back) or saving it returns to the list.
 */
export function PassDayView() {
  const { date } = useAdminDate();
  const { id } = useParams();
  const [params] = useSearchParams();
  const only = params.get('feeDiffers') === 'true';
  const extra = only ? '&feeDiffers=true' : '';
  const navigate = useNavigate();
  const desktop = useDesktop();
  const repo = useAdminRepo();
  const load = useCallback(() => repo.passDay(date, only), [repo, date, only]);
  const { state, reload, refresh } = useAdminLoad(load);
  const close = useCloseToList(dayPath('pass', date, extra));
  const filterId = useId();
  const titleId = useId();

  return (
    <DayShell module="pass" extra={extra}>
      <section className="ds-section" aria-labelledby={titleId}>
        <div className="ds-section__head">
          <h2 id={titleId} className="ds-section__title">
            {t('admin.pass.listTitle')}
          </h2>
          <div className="ds-toolbar">
            <label htmlFor={filterId} className="ds-check">
              <input
                id={filterId}
                type="checkbox"
                checked={only}
                onChange={(e) => void navigate(dayPath('pass', date, e.target.checked ? '&feeDiffers=true' : ''), { replace: true })}
              />
              <span>{t('admin.pass.feeDiffersOnly')}</span>
            </label>
          </div>
        </div>
        <LoadGate state={state} onRetry={reload}>
          {(day) => {
            const pass = id ? day.passes.find((p) => p.id === id) : undefined;
            return (
              <>
                {desktop ? (
                  <AdminPassTable passes={day.passes} totals={day.totals} date={date} filtered={only} selectedId={id} />
                ) : (
                  <>
                    <PassTotals totals={day.totals} />
                    <AdminPassList passes={day.passes} date={date} filtered={only} />
                  </>
                )}
                {id &&
                  (pass ? (
                    <PassEditor key={pass.id} pass={pass} onClose={close} onChanged={refresh} onConflict={refresh} />
                  ) : (
                    <NotFoundDialog title={t('admin.pass.title')} text={t('admin.pass.notFound')} onClose={close} />
                  ))}
              </>
            );
          }}
        </LoadGate>
      </section>
    </DayShell>
  );
}
