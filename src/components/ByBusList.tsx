import { t } from 'i18next';
import { BusType } from '@/core/busType';
import { busTypeLabel, formatCount } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { BusTotal, DayView } from '@/repos/entryRepo';

function Summary({ id, label, rows }: { id: string; label: string; rows: BusTotal[] }) {
  const amount = rows.reduce((s, r) => s + r.amountPaise, 0);
  const tickets = rows.reduce((s, r) => s + r.tickets, 0);
  return (
    <div className="ds-card ds-card--pad ds-stat" data-testid={`bybus-summary-${id}`}>
      <span className="ds-stat__label">{label}</span>
      <span className="ds-stat__value ds-stat__value--money">{formatPaise(amount)}</span>
      <span className="ds-stat__meta">
        {t('counter.busesCount', { count: rows.length })} · {t('counter.ticketsCount', { count: tickets })}
      </span>
    </div>
  );
}

/** The two route-type summaries that replace the day totals on the By bus view. */
export function ByBusSummaries({ view }: { view: DayView }) {
  const inter = view.byBus.filter((b) => b.busType === BusType.Interstate);
  const intra = view.byBus.filter((b) => b.busType !== BusType.Interstate);
  return (
    <div className="app-summaries">
      <Summary id="interstate" label={t('counter.interstate')} rows={inter} />
      <Summary id="intrastate" label={t('counter.intrastate')} rows={intra} />
    </div>
  );
}

/** Day totals per bus (voided entries are already left out). */
export function ByBusList({ view }: { view: DayView }) {
  return (
    <div className="ds-list" role="table" aria-label={t('counter.tabByBus')}>
      <div className="ds-list__head app-bybus app-bybus--head" role="row">
        <span className="ds-overline" role="columnheader">{t('counter.colBus')}</span>
        <span className="ds-overline app-num" role="columnheader">{t('counter.colTrips')}</span>
        <span className="ds-overline app-num" role="columnheader">{t('counter.colTickets')}</span>
        <span className="ds-overline app-num app-num--amount" role="columnheader">{t('counter.colAmount')}</span>
      </div>
      {view.byBus.length === 0 && <p className="ds-field__hint app-empty">{t('counter.noBusesYet')}</p>}
      {view.byBus.map((b) => (
        <div key={b.busId} className="ds-row app-bybus" role="row" data-testid={`bybus-row-${b.regNo}`}>
          <span className="ds-row__main" role="cell">
            <span className="ds-row__title">{b.regNo}</span>
            <span className="ds-row__meta">{busTypeLabel(b.busType)}</span>
          </span>
          <span className="app-num" role="cell">{formatCount(b.entryCount)}</span>
          <span className="app-num" role="cell">{formatCount(b.tickets)}</span>
          <span className="app-num app-num--amount ds-row__figure" role="cell">{formatPaise(b.amountPaise)}</span>
        </div>
      ))}
    </div>
  );
}
