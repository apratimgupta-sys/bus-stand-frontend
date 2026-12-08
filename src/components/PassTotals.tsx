import { t } from 'i18next';
import { formatCount } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { PassTotals as Totals } from '@/repos/passRepo';

/** Passes and fees for the day, then per vehicle type and per shift (voided passes are already left out). */
export function PassTotals({ totals }: { totals: Totals }) {
  const stats = [
    { id: 'passes', label: t('pass.passesLabel'), value: formatCount(totals.count), money: false },
    { id: 'fees', label: t('pass.feesLabel'), value: formatPaise(totals.feePaise), money: true },
  ];
  return (
    <>
      <div className="ds-card ds-card--pad ds-stats app-totals app-totals--two">
        {stats.map((s) => (
          <div key={s.id} className="ds-stat" data-testid={`pass-total-${s.id}`}>
            <span className="ds-stat__label">{s.label}</span>
            <span className={s.money ? 'ds-stat__value ds-stat__value--money' : 'ds-stat__value'}>{s.value}</span>
          </div>
        ))}
      </div>

      {totals.byType.length > 0 && (
        <section className="app-stack app-stack--tight" aria-label={t('pass.byType')}>
          <h2 className="ds-label">{t('pass.byType')}</h2>
          <div className="ds-list">
            {totals.byType.map((r) => (
              <div key={r.vehicleTypeId} className="ds-row" data-testid={`pass-type-${r.vehicleTypeId}`}>
                <span className="ds-row__main">
                  <span className="ds-row__title">{r.vehicleTypeName}</span>
                  <span className="ds-row__meta">{t('pass.passCount', { count: r.count })}</span>
                </span>
                <span className="ds-row__figure">{formatPaise(r.feePaise)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="app-stack app-stack--tight" aria-label={t('pass.byShift')}>
        <h2 className="ds-label">{t('pass.byShift')}</h2>
        <div className="ds-list">
          {totals.byShift.map((r) => (
            <div key={r.shift} className="ds-row" data-testid={`pass-shift-${r.shift}`}>
              <span className="ds-row__main">
                <span className="ds-row__title">{t(`pass.${r.shift}`)}</span>
                <span className="ds-row__meta">{t('pass.passCount', { count: r.count })}</span>
              </span>
              <span className="ds-row__figure">{formatPaise(r.feePaise)}</span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
