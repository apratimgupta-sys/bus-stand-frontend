import { t } from 'i18next';
import { Link } from 'react-router';
import type { DashboardResponse } from '@/admin/dashboard/dashboardApi';
import { rupeesFull } from '@/components/charts/format';
import { dayMonth } from '@/core/display';
import { TableCard } from './TableCard';

type Row = DashboardResponse['deposits'][number];

/** Short (danger), excess (warn), settled (ok) or not deposited (neutral): always in words, the colour only repeats them. */
function Difference({ row }: { row: Row }) {
  const d = row.differencePaise;
  if (row.depositedPaise === null || d === null) return <span className="ds-flag ds-flag--neutral">{t('admin.dashboard.tables.notDeposited')}</span>;
  if (d < 0) return <span className="ds-flag ds-flag--danger">{t('admin.dashboard.tables.short', { amount: rupeesFull(-d) })}</span>;
  if (d > 0) return <span className="ds-flag ds-flag--warn">{t('admin.dashboard.tables.excess', { amount: rupeesFull(d) })}</span>;
  return <span className="ds-flag ds-flag--ok">{t('admin.dashboard.tables.settled')}</span>;
}

/** Cash vs deposits: a row per shift of the range, newest first; the date opens that day in the Daily record. */
export function DepositsTable({ rows, dim, ignoresFilters }: { rows: Row[]; dim: boolean; ignoresFilters: boolean }) {
  const c = (k: string) => t(`admin.dashboard.tables.${k}`);
  return (
    <TableCard title={c('deposits')} dim={dim} aside={ignoresFilters ? <span className="ds-section__meta">{t('admin.dashboard.tiles.depositsIgnore')}</span> : undefined}>
      {rows.length === 0 ? (
        <p className="ds-chartcard__empty" role="status">
          {c('noDeposits')}
        </p>
      ) : (
        <div className="ds-table-wrap ds-table-wrap--scroll" tabIndex={0} role="region" aria-label={c('depositsRows')}>
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th scope="col">{c('date')}</th>
                <th scope="col" className="ds-num-col">
                  {c('expected')}
                </th>
                <th scope="col" className="ds-num-col">
                  {c('deposited')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.date}-${r.shift}`} data-testid={`deposit-${r.date}-${r.shift}`}>
                  <td className="ds-nowrap">
                    <Link to={`/admin/passes?date=${r.date}`} className="ds-link">
                      {dayMonth(r.date)}
                    </Link>
                    <div className="ds-row__meta">{t(`admin.dashboard.filters.${r.shift}`)}</div>
                  </td>
                  <td className="ds-num-col">{rupeesFull(r.expectedPaise)}</td>
                  <td className="ds-num-col">
                    {r.depositedPaise === null ? '—' : rupeesFull(r.depositedPaise)}
                    <div>
                      <Difference row={r} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TableCard>
  );
}
