import { t } from 'i18next';
import { regLabel } from '@/components/regLabel';
import { Link } from 'react-router';
import type { DashboardResponse } from '@/admin/dashboard/dashboardApi';
import { rupeesFull } from '@/components/charts/format';
import { dayMonth } from '@/core/display';
import { passHref } from '@/components/admin/PassList';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import { TableCard } from './TableCard';

/** Issues: the counts of voided passes and fee differences, and the latest rows; a row opens that pass's correction. */
export function IssuesList({ issues, voids, feeDiffers, dim }: { issues: DashboardResponse['issues']; voids: number; feeDiffers: number; dim: boolean }) {
  const c = (k: string) => t(`admin.dashboard.tables.${k}`);
  return (
    <TableCard title={c('issues')} dim={dim} aside={<span className="ds-section__meta">{t('admin.dashboard.tables.issuesSummary', { voids, diffs: feeDiffers })}</span>}>
      {issues.length === 0 ? (
        <p className="ds-chartcard__empty" role="status">
          {c('noIssues')}
        </p>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <caption className="app-sr-only">{t('admin.dashboard.tables.latest', { count: issues.length })}</caption>
            <thead>
              <tr>
                <th scope="col">{c('issueReg')}</th>
                <th scope="col">{c('issueTime')}</th>
                <th scope="col">{c('issueKind')}</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((i) => (
                <tr key={`${i.passId}-${i.kind}`} data-testid={`issue-${i.passId}`} className={i.kind === 'void' ? 'ds-row--void' : undefined}>
                  <td className="ds-nowrap">
                    <Link to={passHref(i.passId, i.date)} className="ds-link">
                      <strong>{regLabel(i.regNo)}</strong>
                    </Link>
                    <div className="ds-row__meta ds-truncate" title={vehicleTypeLabel(i.type)}>
                      {vehicleTypeLabel(i.type)}
                    </div>
                    <div className="ds-row__meta ds-truncate" title={i.officer}>
                      {i.officer}
                    </div>
                  </td>
                  <td className="ds-nowrap">
                    {dayMonth(i.date)}
                    <div className="ds-row__meta">{i.time}</div>
                  </td>
                  <td>
                    <span className={i.kind === 'void' ? 'ds-flag ds-flag--neutral' : 'ds-flag ds-flag--warn'}>{c(i.kind === 'void' ? 'void' : 'feeDiffers')}</span>
                    <div className="ds-row__meta">{rupeesFull(i.feePaise)}</div>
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
