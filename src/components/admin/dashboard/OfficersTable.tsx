import { t } from 'i18next';
import type { DashboardResponse } from '@/admin/dashboard/dashboardApi';
import { rupeesFull } from '@/components/charts/format';
import { formatCount } from '@/core/display';
import { TableCard } from './TableCard';

/** By officer: passes and collection per officer, highest collection first. */
export function OfficersTable({ rows, dim }: { rows: DashboardResponse['byOfficer']; dim: boolean }) {
  const c = (k: string) => t(`admin.dashboard.tables.${k}`);
  return (
    <TableCard title={c('officers')} dim={dim}>
      {rows.length === 0 ? (
        <p className="ds-chartcard__empty" role="status">
          {t('admin.dashboard.empty')}
        </p>
      ) : (
        <div className="ds-table-wrap ds-table-wrap--scroll" tabIndex={0} role="region" aria-label={c('officersRows')}>
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th scope="col">{c('officer')}</th>
                <th scope="col" className="ds-num-col">
                  {c('passes')}
                </th>
                <th scope="col" className="ds-num-col">
                  {c('collection')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.officerId}>
                  <td>
                    <span className="ds-truncate" title={o.name}>
                      {o.name}
                    </span>
                  </td>
                  <td className="ds-num-col">{formatCount(o.passes)}</td>
                  <td className="ds-num-col">{rupeesFull(o.collectionPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TableCard>
  );
}
