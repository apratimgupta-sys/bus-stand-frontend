import { t } from 'i18next';
import { Link } from 'react-router';
import { BusType } from '@/core/busType';
import { busTypeLabel, formatCount, istTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { DayRecord } from '@/repos/adminRepo';
import { entryHref, EntryFlags } from './AdminEntryList';

/** The Daily record from 960px: one row per entry, the day totals (voided left out) in the foot. */
export function DayTable({ day, selectedId, compact = false }: { day: DayRecord; selectedId?: string; compact?: boolean }) {
  if (day.entries.length === 0) {
    return (
      <div className="ds-empty">
        <p className="ds-empty__body">{t('admin.emptyDay')}</p>
      </div>
    );
  }
  return (
    <div className="ds-table-wrap">
      <table className={compact ? 'ds-table ds-table--compact' : 'ds-table'}>
        <caption className="app-sr-only">{t('admin.table.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('admin.table.time')}</th>
            <th scope="col">{t('counter.colBus')}</th>
            <th scope="col">{t('admin.table.type')}</th>
            <th scope="col">{t('admin.table.officer')}</th>
            <th scope="col" className="ds-num-col">
              {t('counter.colTickets')}
            </th>
            <th scope="col" className="ds-num-col">
              {t('counter.colAmount')}
            </th>
            <th scope="col">{t('admin.table.flags')}</th>
            <th scope="col" className="ds-action-col">
              <span className="app-sr-only">{t('admin.table.action')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {day.entries.map((e) => {
            const cls = [e.isVoided && 'ds-row--void', e.id === selectedId && 'ds-row--selected'].filter(Boolean).join(' ');
            const struck = e.isVoided ? 'ds-strike' : undefined;
            return (
              <tr key={e.id} data-testid={`admin-row-${e.id}`} className={cls || undefined} aria-current={e.id === selectedId ? 'true' : undefined}>
                <td className="ds-nowrap">{istTime(e.deviceCreatedAt)}</td>
                <td className={struck ? `ds-nowrap ${struck}` : 'ds-nowrap'}>
                  <strong>{e.regNoSnapshot}</strong>
                </td>
                <td>
                  <span className={e.busTypeSnapshot === BusType.Interstate ? 'ds-chip ds-chip--inter' : 'ds-chip ds-chip--intra'}>
                    {busTypeLabel(e.busTypeSnapshot)}
                  </span>
                </td>
                <td>{e.officerNameSnapshot}</td>
                <td className={struck ? `ds-num-col ${struck}` : 'ds-num-col'}>{formatCount(e.tickets)}</td>
                <td className={struck ? `ds-num-col ${struck}` : 'ds-num-col'}>{formatPaise(e.amountPaise)}</td>
                <td>
                  <EntryFlags entry={e} />
                </td>
                <td className="ds-action-col">
                  <Link to={entryHref(e.id, day.date)} className="ds-btn ds-btn--secondary ds-btn--sm" aria-label={`${t('admin.table.correct')} ${e.regNoSnapshot}`}>
                    {t('admin.table.correct')}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr data-testid="day-totals">
            <td colSpan={4}>{t('admin.table.total')}</td>
            <td className="ds-num-col">{formatCount(day.totals.tickets)}</td>
            <td className="ds-num-col">{formatPaise(day.totals.amountPaise)}</td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
