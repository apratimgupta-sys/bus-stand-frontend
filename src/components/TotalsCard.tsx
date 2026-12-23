import { t } from 'i18next';
import { formatCount } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { DayView } from '@/repos/entryRepo';

/** Entries, tickets and collection for the day (voided entries are already left out). */
export function TotalsCard({ view }: { view: Pick<DayView, 'entryCount' | 'tickets' | 'amountPaise'> }) {
  const stats = [
    { id: 'entries', label: t('counter.entriesLabel'), value: formatCount(view.entryCount), money: false },
    { id: 'tickets', label: t('counter.ticketsLabel'), value: formatCount(view.tickets), money: false },
    { id: 'collected', label: t('counter.collectedLabel'), value: formatPaise(view.amountPaise), money: true },
  ];
  return (
    <div className="ds-card ds-card--pad ds-stats app-totals app-totals--money">
      {stats.map((s) => (
        <div key={s.id} className="ds-stat" data-testid={`total-${s.id}`}>
          <span className="ds-stat__label">{s.label}</span>
          <span className={s.money ? 'ds-stat__value ds-stat__value--money' : 'ds-stat__value'}>{s.value}</span>
        </div>
      ))}
    </div>
  );
}
