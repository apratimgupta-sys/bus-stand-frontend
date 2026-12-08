import { t } from 'i18next';
import type { Shift } from '@/core/shift';
import { formatPaise } from '@/core/money';

export interface ShiftTotal {
  shift: Shift;
  count: number;
  amountPaise: number;
}

/**
 * Morning and Evening for the day: how many records and how much money (voided ones already left out).
 * Shared by Vehicle Pass and Ticket Entries, so the officer sees the cash to hand over per shift.
 */
export function ShiftTotals({ rows, countLabel, testIdPrefix }: { rows: ShiftTotal[]; countLabel: (count: number) => string; testIdPrefix: string }) {
  return (
    <section className="app-stack app-stack--tight" aria-label={t('pass.byShift')}>
      <h2 className="ds-label">{t('pass.byShift')}</h2>
      <div className="ds-list">
        {rows.map((r) => (
          <div key={r.shift} className="ds-row" data-testid={`${testIdPrefix}-${r.shift}`}>
            <span className="ds-row__main">
              <span className="ds-row__title">{t(`pass.${r.shift}`)}</span>
              <span className="ds-row__meta">{countLabel(r.count)}</span>
            </span>
            <span className="ds-row__figure">{formatPaise(r.amountPaise)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
