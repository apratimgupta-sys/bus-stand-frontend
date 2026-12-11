import { t } from 'i18next';
import { useState } from 'react';
import type { DashboardFilter, DashboardShift } from '@/admin/dashboard/dashboardApi';
import { Dialog } from '@/components/Dialog';

export interface FilterOption {
  id: string;
  name: string;
}

type Which = 'types' | 'shift' | 'officers';

/** The picker of one filter, in a sheet on the phone and a dialog on a wide screen. It changes the filter only on Apply. */
function FilterDialog({
  which,
  filter,
  options,
  onApply,
  onCancel,
}: {
  which: Which;
  filter: DashboardFilter;
  /** The choices of a multi-select; null while they load. */
  options: FilterOption[] | null;
  onApply: (patch: Partial<DashboardFilter>) => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(which === 'types' ? filter.types : filter.officers);
  const [shift, setShift] = useState<DashboardShift | null>(filter.shift);
  const title = t(`admin.dashboard.filters.${which === 'types' ? 'type' : which === 'officers' ? 'officer' : 'shift'}`);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const apply = () => onApply(which === 'shift' ? { shift } : which === 'types' ? { types: picked } : { officers: picked });

  return (
    <Dialog
      form
      title={title}
      onCancel={onCancel}
      actions={
        <>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel}>
            {t('admin.dashboard.filters.cancel')}
          </button>
          <button type="button" className="ds-btn ds-btn--primary" onClick={apply}>
            {t('admin.dashboard.filters.apply')}
          </button>
        </>
      }
    >
      {which === 'shift' ? (
        <div className="ds-stack ds-stack--sm" role="radiogroup" aria-label={title}>
          {([null, 'morning', 'evening'] as const).map((s) => (
            <label key={s ?? 'all'} className="ds-check">
              <input type="radio" name="dashboard-shift" checked={shift === s} onChange={() => setShift(s)} />
              <span>{t(`admin.dashboard.filters.${s ?? 'all'}`)}</span>
            </label>
          ))}
        </div>
      ) : options === null ? (
        <p className="ds-empty__body" role="status">
          {t('admin.dashboard.filters.loadingOptions')}
        </p>
      ) : options.length === 0 ? (
        <p className="ds-empty__body">{t('admin.dashboard.filters.noOptions')}</p>
      ) : (
        <div className="ds-stack ds-stack--sm" role="group" aria-label={title}>
          {options.map((o) => (
            <label key={o.id} className="ds-check">
              <input type="checkbox" checked={picked.includes(o.id)} onChange={() => toggle(o.id)} />
              <span>{o.name}</span>
            </label>
          ))}
        </div>
      )}
    </Dialog>
  );
}

/**
 * Vehicle type, Shift and Officer filters with a count of what is chosen, Clear, and the CSV download at the right end.
 * Clear resets the three filters, never the range.
 */
export function FilterBar({
  filter,
  types,
  officers,
  onChange,
  onDownload,
  downloadDisabled,
}: {
  filter: DashboardFilter;
  types: FilterOption[] | null;
  officers: FilterOption[] | null;
  onChange: (patch: Partial<DashboardFilter>) => void;
  onDownload: () => void;
  downloadDisabled: boolean;
}) {
  const [open, setOpen] = useState<Which | null>(null);
  const any = filter.types.length > 0 || filter.shift !== null || filter.officers.length > 0;
  const f = (k: string) => t(`admin.dashboard.filters.${k}`);

  const multi = (which: 'types' | 'officers', label: string) => {
    const n = filter[which].length;
    return (
      <button type="button" className="ds-filters__btn" aria-haspopup="dialog" aria-expanded={open === which} onClick={() => setOpen(which)}>
        {label}
        {n > 0 && (
          <>
            {' '}
            <span className="ds-filters__count" aria-label={t('admin.dashboard.filters.chosen', { count: n })}>
              {n}
            </span>
          </>
        )}
      </button>
    );
  };

  return (
    <div className="ds-filters" role="group" aria-label={f('label')}>
      {multi('types', f('type'))}
      <button type="button" className="ds-filters__btn" aria-haspopup="dialog" aria-expanded={open === 'shift'} onClick={() => setOpen('shift')}>
        {filter.shift ? t('admin.dashboard.filters.shiftValue', { value: f(filter.shift) }) : f('shift')}
      </button>
      {multi('officers', f('officer'))}
      {any && (
        <button type="button" className="ds-filters__clear" onClick={() => onChange({ types: [], shift: null, officers: [] })}>
          {f('clear')}
        </button>
      )}
      <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm ds-filters__action" onClick={onDownload} disabled={downloadDisabled}>
        {f('download')}
      </button>
      {open && (
        <FilterDialog
          which={open}
          filter={filter}
          options={open === 'types' ? types : open === 'officers' ? officers : null}
          onApply={(patch) => {
            setOpen(null);
            onChange(patch);
          }}
          onCancel={() => setOpen(null)}
        />
      )}
    </div>
  );
}
