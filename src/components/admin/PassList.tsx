import { t } from 'i18next';
import { regLabel } from '@/components/regLabel';
import { Link } from 'react-router';
import { formatCount, istTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import type { AdminPass, AdminPassTotals } from '@/repos/adminRepo';

/** The correction dialog of a pass, over that day's list (keeping the fee filter, so the list behind it stays as it is). */
export const passHref = (id: string, date: string, filtered = false): string => `/admin/pass/${id}?date=${date}${filtered ? '&feeDiffers=true' : ''}`;

/** The warn flag of a pass whose fee is not the fee list's fee for its date, and VOIDED. Words, not colour alone. */
export function PassFlags({ pass }: { pass: AdminPass }) {
  if (!pass.feeDiffers && !pass.isVoided) return null;
  return (
    <span className="ds-flags">
      {pass.isVoided && <span className="ds-flag ds-flag--neutral">{t('admin.pass.chipVoided')}</span>}
      {pass.feeDiffers && <span className="ds-flag ds-flag--warn">{t('pass.feeDiffers')}</span>}
    </span>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  return (
    <div className="ds-empty">
      <p className="ds-empty__body">{t(filtered ? 'admin.pass.feeDiffersEmpty' : 'admin.pass.emptyDay')}</p>
    </div>
  );
}

/** One day's passes from the server, voided ones struck through. The whole row opens the correction. */
export function AdminPassList({ passes, date, filtered }: { passes: AdminPass[]; date: string; filtered: boolean }) {
  if (passes.length === 0) return <Empty filtered={filtered} />;
  return (
    <div className="ds-list">
      {passes.map((p) => (
        <Link key={p.id} to={passHref(p.id, date, filtered)} data-testid={`admin-pass-${p.id}`} className={p.isVoided ? 'ds-row ds-row--void' : 'ds-row'}>
          <span className="ds-row__time">{istTime(p.deviceCreatedAt)}</span>
          <span className="ds-row__main">
            <span className="ds-row__title">{regLabel(p.regNoSnapshot)}</span>
            <span className="ds-row__meta">{t('admin.pass.rowLine', { type: vehicleTypeLabel(p.vehicleTypeNameSnapshot), officer: p.officerNameSnapshot })}</span>
          </span>
          <span className="ds-row__end">
            <span className="ds-row__figure">{formatPaise(p.feePaise)}</span>
            <PassFlags pass={p} />
          </span>
        </Link>
      ))}
    </div>
  );
}

/** From 960px: one row per pass, the day totals (voided left out) in the foot. */
export function AdminPassTable({
  passes,
  totals,
  date,
  filtered,
  selectedId,
}: {
  passes: AdminPass[];
  totals: AdminPassTotals;
  date: string;
  filtered: boolean;
  selectedId?: string;
}) {
  if (passes.length === 0) return <Empty filtered={filtered} />;
  const tt = (k: string) => t(`admin.pass.table.${k}`);
  return (
    <div className="ds-table-wrap">
      <table className="ds-table">
        <caption className="app-sr-only">{tt('caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{tt('time')}</th>
            <th scope="col">{tt('reg')}</th>
            <th scope="col">{tt('type')}</th>
            <th scope="col">{tt('officer')}</th>
            <th scope="col" className="ds-num-col">
              {tt('fee')}
            </th>
            <th scope="col">{tt('flags')}</th>
            <th scope="col" className="ds-action-col">
              <span className="app-sr-only">{t('admin.table.action')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {passes.map((p) => {
            const cls = [p.isVoided && 'ds-row--void', p.id === selectedId && 'ds-row--selected'].filter(Boolean).join(' ');
            const struck = p.isVoided ? 'ds-strike' : undefined;
            return (
              <tr key={p.id} data-testid={`admin-pass-${p.id}`} className={cls || undefined} aria-current={p.id === selectedId ? 'true' : undefined}>
                <td className="ds-nowrap">{istTime(p.deviceCreatedAt)}</td>
                <td className={struck ? `ds-nowrap ${struck}` : 'ds-nowrap'}>
                  <strong>{regLabel(p.regNoSnapshot)}</strong>
                </td>
                <td>{vehicleTypeLabel(p.vehicleTypeNameSnapshot)}</td>
                <td>{p.officerNameSnapshot}</td>
                <td className={struck ? `ds-num-col ${struck}` : 'ds-num-col'}>{formatPaise(p.feePaise)}</td>
                <td>
                  <PassFlags pass={p} />
                </td>
                <td className="ds-action-col">
                  <Link to={passHref(p.id, date, filtered)} className="ds-btn ds-btn--secondary ds-btn--sm" aria-label={t('admin.pass.correctLabel', { reg: regLabel(p.regNoSnapshot) })}>
                    {t('admin.pass.correct')}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr data-testid="pass-day-totals">
            <td colSpan={4}>
              {tt('total')} · {formatCount(totals.count)}
            </td>
            <td className="ds-num-col">{formatPaise(totals.feePaise)}</td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
