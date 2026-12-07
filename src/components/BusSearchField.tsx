import { t } from 'i18next';
import { useEffect, useId, useMemo, useState, type Ref } from 'react';
import { useServices } from '@/app/services';
import { busTypeLabel } from '@/core/display';
import type { Bus } from '@/db/schema';
import { createBusRepo } from '@/repos/busRepo';
import { Icon } from './Icon';

export interface BusChoice {
  id: string;
  regNo: string;
  busType: number;
}

const MAX_SHOWN = 8;

/** Registration search, the matching buses, and "Add a new bus" as the last row. */
export function BusSearchField({
  query,
  onQueryChange,
  selectedId,
  onSelect,
  onAddBus,
  inputRef,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  selectedId: string | null;
  onSelect: (bus: BusChoice) => void;
  /** Gets the text typed so far, so the sheet opens with it. */
  onAddBus: (typed: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const { db } = useServices();
  const buses = useMemo(() => createBusRepo(db), [db]);
  const [results, setResults] = useState<Bus[]>([]);
  const inputId = useId();

  // Searched on the registration key, so "jh 01 ab" finds JH01AB1234. Newer searches win.
  useEffect(() => {
    let cancelled = false;
    buses
      .search(query)
      .catch((): Bus[] => [])
      .then((rows) => {
        if (!cancelled) setResults(rows.slice(0, MAX_SHOWN));
      });
    return () => {
      cancelled = true;
    };
  }, [buses, query]);

  return (
    <div className="ds-field">
      <label htmlFor={inputId} className="ds-label">
        {t('entry.busLabel')}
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
        {results.map((b) => {
          const selected = b.id === selectedId;
          return (
            <button
              key={b.id}
              type="button"
              className={selected ? 'ds-row app-busrow ds-row--selected' : 'ds-row app-busrow'}
              aria-pressed={selected}
              onClick={() => onSelect(b)}
            >
              <span className="ds-row__main">
                <span className="ds-row__title">{b.regNo}</span>
                <span className="ds-row__meta">{busTypeLabel(b.busType)}</span>
              </span>
              {selected && <Icon name="check" strokeWidth={2.4} className="app-busrow__check" label={t('entry.selected')} />}
            </button>
          );
        })}
        {results.length === 0 && query.trim().length > 0 && <p className="ds-field__hint app-nomatch">{t('entry.noMatches')}</p>}
        <button type="button" className="ds-row ds-row--action app-busrow" onClick={() => onAddBus(query.trim())}>
          {t('entry.addBus')}
        </button>
      </div>
    </div>
  );
}
