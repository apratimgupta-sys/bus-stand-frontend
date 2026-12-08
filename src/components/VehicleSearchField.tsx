import { t } from 'i18next';
import { useEffect, useId, useMemo, useState, type Ref } from 'react';
import { useServices } from '@/app/services';
import type { Vehicle } from '@/db/schema';
import { createFeeRepo } from '@/repos/feeRepo';
import { createVehicleRepo } from '@/repos/vehicleRepo';
import { Icon } from './Icon';

const MAX_SHOWN = 8;

/** Registration search over the Vehicle Pass vehicle list (not the buses), and "Add vehicle" as the last row. */
export function VehicleSearchField({
  query,
  onQueryChange,
  selectedId,
  onSelect,
  onAddVehicle,
  inputRef,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  selectedId: string | null;
  onSelect: (vehicle: Vehicle) => void;
  /** Gets the text typed so far, so the sheet opens with it. */
  onAddVehicle: (typed: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const { db } = useServices();
  const vehicles = useMemo(() => createVehicleRepo(db), [db]);
  const fees = useMemo(() => createFeeRepo(db), [db]);
  const [results, setResults] = useState<Vehicle[]>([]);
  const [typeNames, setTypeNames] = useState<Map<string, string>>(new Map());
  const inputId = useId();

  useEffect(() => {
    let cancelled = false;
    fees
      .types()
      .catch(() => [])
      .then((rows) => {
        if (!cancelled) setTypeNames(new Map(rows.map((r) => [r.id, r.name])));
      });
    return () => {
      cancelled = true;
    };
  }, [fees]);

  // Searched on the registration key, so "jh 01 cc" finds JH01CC1111. Newer searches win.
  useEffect(() => {
    let cancelled = false;
    vehicles
      .search(query)
      .catch((): Vehicle[] => [])
      .then((rows) => {
        if (!cancelled) setResults(rows.slice(0, MAX_SHOWN));
      });
    return () => {
      cancelled = true;
    };
  }, [vehicles, query]);

  return (
    <div className="ds-field">
      <label htmlFor={inputId} className="ds-label">
        {t('pass.regLabel')}
      </label>
      <div className="app-search">
        <Icon name="search" size={18} />
        <input
          id={inputId}
          ref={inputRef}
          className="app-search__input"
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
        />
      </div>
      <div className="ds-list">
        {results.map((v) => {
          const selected = v.id === selectedId;
          return (
            <button
              key={v.id}
              type="button"
              className={selected ? 'ds-row app-busrow ds-row--selected' : 'ds-row app-busrow'}
              aria-pressed={selected}
              onClick={() => onSelect(v)}
            >
              <span className="ds-row__main">
                <span className="ds-row__title">{v.regNo}</span>
                <span className="ds-row__meta">{typeNames.get(v.vehicleTypeId) ?? ''}</span>
              </span>
              {selected && <Icon name="check" strokeWidth={2.4} className="app-busrow__check" label={t('entry.selected')} />}
            </button>
          );
        })}
        {results.length === 0 && query.trim().length > 0 && <p className="ds-field__hint app-nomatch">{t('pass.noMatches')}</p>}
        <button type="button" className="ds-row ds-row--action app-busrow" onClick={() => onAddVehicle(query.trim())}>
          {t('pass.addVehicleRow')}
        </button>
      </div>
    </div>
  );
}
