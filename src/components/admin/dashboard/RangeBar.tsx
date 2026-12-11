import { t } from 'i18next';
import { useId, useState } from 'react';
import type { DashboardFilter } from '@/admin/dashboard/dashboardApi';
import { MIN_DATE, PRESETS, validateCustom, type RangePreset } from '@/admin/dashboard/ranges';

/**
 * The period of the whole dashboard: preset chips (one pressed) and a custom from-to that applies only on Apply.
 * `onPreset` and `onCustom` change the URL; `todayIst` is the latest date a custom range may end on.
 */
export function RangeBar({
  filter,
  todayIst,
  onPreset,
  onCustom,
}: {
  filter: DashboardFilter;
  todayIst: string;
  onPreset: (preset: RangePreset) => void;
  onCustom: (from: string, to: string) => void;
}) {
  const custom = filter.range === 'custom';
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(filter.from);
  const [to, setTo] = useState(filter.to);
  const [error, setError] = useState<string | null>(null);
  // The address is the truth: when the period in it changes (a bucket drill-down, Back, Forward), the form follows it.
  // An edit in progress is kept until then, because typing does not change the address.
  const urlKey = `${filter.range}|${filter.from}|${filter.to}`;
  const [seenKey, setSeenKey] = useState(urlKey);
  if (seenKey !== urlKey) {
    setSeenKey(urlKey);
    setFrom(filter.from);
    setTo(filter.to);
    setError(null);
    setOpen(false);
  }
  const showCustom = open || custom;
  const errorId = useId();
  const fromId = useId();
  const toId = useId();

  function apply() {
    const key = validateCustom(from, to, todayIst);
    setError(key);
    if (key === null) {
      onCustom(from, to);
      setOpen(false);
    }
  }

  const pick = (preset: RangePreset) => {
    setOpen(false);
    setError(null);
    onPreset(preset);
  };

  return (
    <div className="ds-range" role="group" aria-label={t('admin.dashboard.range.label')}>
      <div className="ds-range__chips">
        {PRESETS.map((p) => (
          <button key={p} type="button" className="ds-range__chip" aria-pressed={!showCustom && filter.range === p} onClick={() => pick(p)}>
            {t(`admin.dashboard.range.${p}`)}
          </button>
        ))}
        <button
          type="button"
          className="ds-range__chip"
          aria-pressed={showCustom}
          onClick={() => {
            setFrom(filter.from);
            setTo(filter.to);
            setError(null);
            setOpen(true);
          }}
        >
          {t('admin.dashboard.range.custom')}
        </button>
      </div>
      {showCustom && (
        <form
          className="ds-range__custom"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <div className="ds-field">
            <label htmlFor={fromId} className="ds-label">
              {t('admin.dashboard.range.from')}
            </label>
            <input id={fromId} type="date" className="ds-input" value={from} min={MIN_DATE} max={todayIst} aria-invalid={error ? true : undefined} aria-describedby={errorId} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="ds-field">
            <label htmlFor={toId} className="ds-label">
              {t('admin.dashboard.range.to')}
            </label>
            <input id={toId} type="date" className="ds-input" value={to} min={MIN_DATE} max={todayIst} aria-invalid={error ? true : undefined} aria-describedby={errorId} onChange={(e) => setTo(e.target.value)} />
          </div>
          <button type="submit" className="ds-btn ds-btn--primary ds-btn--sm">
            {t('admin.dashboard.range.apply')}
          </button>
          {error ? (
            <p id={errorId} className="ds-field__error" role="alert">
              {t(error)}
            </p>
          ) : (
            <p id={errorId} className="ds-field__hint">
              {t('admin.dashboard.range.hint')}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
