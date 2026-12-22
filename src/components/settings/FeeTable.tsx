import { t } from 'i18next';
import { feeFor } from '@/core/fees';
import { dayMonth, dayMonthTime, dayMonthYear } from '@/core/display';
import { formatPaise, formatRupeesShort } from '@/core/money';
import type { FeeHistoryRow, FeeList, FeeType } from '@/api/feesApi';
import { vehicleTypeLabel } from '@/i18n/vehicleType';

/** "15 Dec" within the current year, "1 Jan 2000" otherwise. */
export const feeDate = (date: string, today: string): string => (date.slice(0, 4) === today.slice(0, 4) ? dayMonth(date) : dayMonthYear(date));

/** Newest change first (time, then id), whatever order the server sent. */
export const newestChangeFirst = (rows: FeeHistoryRow[]): FeeHistoryRow[] =>
  [...rows].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));

function whoChanged(row: FeeHistoryRow): string {
  if (row.officerName) return row.officerName;
  if (row.changedByRole === 'Admin') return t('settings.who.admin');
  if (row.changedByRole === 'System') return t('settings.who.system');
  return t('settings.who.counter');
}

/** The dates after today on which a type's fee changes, soonest first. */
const upcomingDates = (history: FeeHistoryRow[], typeId: string, today: string): string[] =>
  [...new Set(history.filter((r) => r.vehicleTypeId === typeId && r.effectiveFrom > today).map((r) => r.effectiveFrom))].sort();

/**
 * The fee list: the fee of each type today, any upcoming change, then the full history, newest change
 * first. Fees are never edited; a change adds a row.
 */
export function FeeTable({
  list,
  today,
  blocked,
  onToggleActive,
}: {
  list: FeeList;
  today: string;
  blocked: boolean;
  onToggleActive: (type: FeeType) => void;
}) {
  const typeName = new Map(list.types.map((ty) => [ty.id, vehicleTypeLabel(ty.name)]));
  // The seeded starting fees are not changes anyone made; they stay out of the history.
  const changes = list.history.filter((r) => r.changedByRole !== 'System');
  return (
    <div className="ds-fees">
      <div>
        {list.types.map((ty) => {
          const fee = feeFor(list.history, ty.id, today);
          return (
            <div key={ty.id} className={ty.isActive ? 'ds-fees__item' : 'ds-fees__item ds-fees__item--off'} data-testid={`fee-type-${ty.id}`}>
              <span className="ds-fees__main">
                <span className="ds-fees__name">
                  <span className="ds-fees__type">{vehicleTypeLabel(ty.name)}</span>
                  {!ty.isActive && <span className="ds-flag ds-flag--neutral">{t('settings.deactivated')}</span>}
                </span>
                {upcomingDates(list.history, ty.id, today).map((d) => (
                  <span key={d} className="ds-fees__upcoming">
                    {t('settings.upcoming', { fee: formatRupeesShort(feeFor(list.history, ty.id, d) ?? 0), date: feeDate(d, today) })}
                  </span>
                ))}
              </span>
              <span className="ds-fees__end">
                <span className="ds-fees__fee">{fee === null ? '' : formatPaise(fee)}</span>
                <button
                  type="button"
                  className="ds-btn ds-btn--secondary ds-btn--sm"
                  disabled={blocked}
                  aria-label={t(ty.isActive ? 'settings.deactivateLabel' : 'settings.restoreLabel', { name: vehicleTypeLabel(ty.name) })}
                  onClick={() => onToggleActive(ty)}
                >
                  {t(ty.isActive ? 'settings.deactivate' : 'settings.restore')}
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {changes.length === 0 ? (
        <div className="ds-empty ds-empty--plain">
          <p className="ds-empty__body">{t('settings.historyEmpty')}</p>
        </div>
      ) : (
        <ul className="ds-fees__history" aria-label={t('settings.historyTitle')}>
          {newestChangeFirst(changes).map((r) => (
            <li key={r.id} data-testid={`fee-history-${r.id}`}>
              <span>{t('settings.historyRow', { type: typeName.get(r.vehicleTypeId) ?? '', date: feeDate(r.effectiveFrom, today) })}</span>
              <b>{formatPaise(r.feePaise)}</b>
              <span className="ds-fees__who">{t('settings.historyWho', { who: whoChanged(r), when: dayMonthTime(new Date(r.createdAt)) })}</span>
              {r.reason && <span className="ds-fees__reason">{t('settings.historyReason', { reason: r.reason })}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
