import { t } from 'i18next';
import { useCallback, useId, useState } from 'react';
import { Icon } from '@/components/Icon';
import { busTypeLabel } from '@/core/display';
import { regKey } from '@/core/keys';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { LoadGate } from './LoadGate';

export interface PickedBus {
  id: string;
  regNo: string;
  busType: number;
}

const option = (b: PickedBus) => t('admin.entry.busOption', { reg: b.regNo, type: busTypeLabel(b.busType) });

/** The bus of an entry. Opens the list of active buses (search by registration); pick one. */
export function BusPicker({ selected, onSelect }: { selected: PickedBus; onSelect: (bus: PickedBus) => void }) {
  const repo = useAdminRepo();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const load = useCallback(() => repo.buses(), [repo]);
  const { state, reload } = useAdminLoad(load);
  const ids = { field: useId(), search: useId() };

  return (
    <div className="ds-field">
      <label htmlFor={ids.field} className="ds-label">
        {t('admin.entry.busLabel')}
      </label>
      <button
        id={ids.field}
        type="button"
        className="ds-input app-picker"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{option(selected)}</span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <div className="ds-list">
          <div className="app-search">
            <Icon name="search" />
            <input
              id={ids.search}
              className="app-search__input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.entry.busSearch')}
              aria-label={t('admin.entry.busSearch')}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
          </div>
          <LoadGate state={state} onRetry={reload}>
            {(buses) => {
              const key = regKey(query);
              const shown = buses.filter((b) => b.isActive && regKey(b.regNo).includes(key));
              return (
                <div className="app-pickerlist">
                  {shown.length === 0 && <p className="ds-field__hint app-nomatch">{t('admin.entry.noBuses')}</p>}
                  {shown.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={b.id === selected.id ? 'ds-row ds-row--selected app-busrow' : 'ds-row app-busrow'}
                      aria-current={b.id === selected.id ? 'true' : undefined}
                      onClick={() => {
                        onSelect(b);
                        setOpen(false);
                        setQuery('');
                      }}
                    >
                      <span className="ds-row__title">{option(b)}</span>
                    </button>
                  ))}
                </div>
              );
            }}
          </LoadGate>
        </div>
      )}
    </div>
  );
}
