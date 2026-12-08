import { t } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { amountError, ticketsError } from '@/core/entryInput';
import { DayLockedError } from '@/core/errors';
import { regKey } from '@/core/keys';
import { dayMonthTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { Bus } from '@/db/schema';
import { syncScheduler } from '@/sync/syncScheduler';
import { AddBusSheet } from './AddBusSheet';
import { BackHeader } from './BackHeader';
import { BusSearchField, type BusChoice } from './BusSearchField';
import { Icon } from './Icon';

export interface EntryValues {
  busId: string;
  tickets: number;
  amountPaise: number;
}

export interface EntryFormInitial {
  bus: BusChoice;
  tickets: string;
  amount: string;
}

type Failure = 'locked' | 'failed';

/**
 * The entry form shared by New entry and Edit. `onSubmit` resolves when the entry is stored; with
 * `next` the form clears and stays, otherwise the caller leaves the screen (the form stays busy until then).
 */
export function EntryForm({
  title,
  officerName,
  initial,
  allowNext,
  backTo,
  onSubmit,
}: {
  title: string;
  officerName: string;
  initial?: EntryFormInitial;
  allowNext: boolean;
  backTo: string;
  onSubmit: (values: EntryValues, next: boolean) => Promise<void>;
}) {
  const [bus, setBus] = useState<BusChoice | null>(initial?.bus ?? null);
  const [query, setQuery] = useState(initial?.bus.regNo ?? '');
  // The text is kept as typed; only parseRupeesToPaise (through amountError) turns it into a number.
  const [tickets, setTickets] = useState(initial?.tickets ?? '');
  const [amount, setAmount] = useState(initial?.amount ?? '');
  /** The officer changed the registration after a bus was chosen; the choice was dropped. */
  const [unpicked, setUnpicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // set synchronously: a second click before re-render must not save twice
  const alive = useRef(true);
  const [failed, setFailed] = useState<Failure | null>(null);
  const [saved, setSaved] = useState(false);
  const [openedAt] = useState(() => new Date());
  /** The typed text the Add bus sheet opened with, or null while it is closed. */
  const [addingBus, setAddingBus] = useState<string | null>(null);
  const busInput = useRef<HTMLInputElement>(null);
  const ids = { tickets: useId(), ticketsErr: useId(), amount: useId(), amountErr: useId(), preview: useId() };

  // StrictMode runs effect, cleanup, effect: the body must set the flag back to true.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The chosen bus must stay the one on screen: typing another registration drops it, and Save waits
  // until a bus is picked from the list again.
  function changeQuery(q: string) {
    setQuery(q);
    setSaved(false);
    if (bus && regKey(q) !== regKey(bus.regNo)) {
      setBus(null);
      setUnpicked(true);
    }
  }

  function selectBus(b: BusChoice) {
    setBus(b);
    setUnpicked(false);
    setSaved(false);
  }

  const tk = ticketsError(tickets, t);
  const am = amountError(amount, t);
  const valid = bus !== null && tk.value !== null && am.value !== null;

  async function submit(next: boolean) {
    if (inFlight.current || !valid || busy || !bus || tk.value === null || am.value === null) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(false);
    // After a plain Save the caller leaves the screen: the guard stays held until the form unmounts,
    // because the navigation runs in a transition and the old form can still take a second tap meanwhile.
    let leaving = false;
    try {
      await onSubmit({ busId: bus.id, tickets: tk.value, amountPaise: am.value }, next);
      leaving = !next;
      if (next && alive.current) {
        setTickets('');
        setAmount('');
        setBus(null);
        setQuery('');
        setUnpicked(false);
        setSaved(true);
        busInput.current?.focus();
      }
    } catch (e) {
      // After IST midnight the day is closed for good: retrying cannot work, so say so.
      if (alive.current) setFailed(e instanceof DayLockedError ? 'locked' : 'failed');
    } finally {
      if (!leaving) {
        inFlight.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }

  // A bus from the Add bus sheet (new, or the existing one with the same key) comes back selected.
  const picked = (b: Bus, isNew: boolean) => {
    if (isNew) syncScheduler.nudge();
    setAddingBus(null);
    setQuery(b.regNo);
    selectBus(b);
  };

  return (
    <main className="ds-root app-screen">
      <BackHeader
        title={title}
        sub={t('entry.subLine', { officer: officerName, when: dayMonthTime(openedAt) })}
        backTo={backTo}
      />

      <form
        className="app-formbody"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
      >
        <div className="app-column app-body app-grow">
          {failed === 'locked' && (
            <div className="ds-banner ds-banner--neutral" role="status">
              <Icon name="lock" />
              <span>{t('entry.dayLocked')}</span>
            </div>
          )}
          <BusSearchField
            query={query}
            onQueryChange={changeQuery}
            selectedId={bus?.id ?? null}
            onSelect={selectBus}
            onAddBus={setAddingBus}
            inputRef={busInput}
          />
          {unpicked && !bus && (
            <p className="ds-field__error" role="alert">
              {t('entry.pickBus')}
            </p>
          )}

          <div className="ds-fields-2">
            <div className="ds-field">
              <label htmlFor={ids.tickets} className="ds-label">
                {t('entry.ticketsLabel')}
              </label>
              <input
                id={ids.tickets}
                className="ds-input ds-input--figure"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="0"
                value={tickets}
                onChange={(e) => {
                  setTickets(e.target.value);
                  setSaved(false);
                }}
                aria-invalid={tk.error ? true : undefined}
                aria-describedby={tk.error ? ids.ticketsErr : undefined}
              />
            </div>
            <div className="ds-field">
              <label htmlFor={ids.amount} className="ds-label">
                {t('entry.amountLabel')}
              </label>
              <input
                id={ids.amount}
                className="ds-input ds-input--figure"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setSaved(false);
                }}
                aria-invalid={am.error ? true : undefined}
                aria-describedby={am.error ? ids.amountErr : am.value !== null ? ids.preview : undefined}
              />
            </div>
          </div>
          {am.value !== null && (
            <p id={ids.preview} className="ds-field__hint app-preview" data-testid="amount-preview">
              {t('entry.amountPreview', { amount: formatPaise(am.value) })}
            </p>
          )}
          {tk.error && (
            <p id={ids.ticketsErr} className="ds-field__error" role="alert">
              {tk.error}
            </p>
          )}
          {am.error && (
            <p id={ids.amountErr} className="ds-field__error" role="alert">
              {am.error}
            </p>
          )}
          {failed === 'failed' && (
            <p className="ds-field__error" role="alert">
              {t('entry.saveFailed')}
            </p>
          )}
          {saved && (
            <p className="ds-field__hint app-saved" role="status">
              <Icon name="check" size={16} strokeWidth={2.4} className="ds-glyph--ok" />
              {t('entry.savedNext')}
            </p>
          )}
          <p className="ds-field__hint">{t('entry.helper')}</p>
        </div>

        <footer className="app-footer app-footer--add">
          <div className="app-column app-actions">
            {allowNext && (
              <button type="button" className="ds-btn ds-btn--secondary" onClick={() => void submit(true)} disabled={!valid || busy}>
                {t('entry.saveNext')}
              </button>
            )}
            <button type="submit" className="ds-btn ds-btn--primary" disabled={!valid || busy}>
              {t('entry.save')}
            </button>
          </div>
        </footer>
      </form>

      {addingBus !== null && (
        <AddBusSheet initialReg={addingBus} onAdded={(b) => picked(b, true)} onUseExisting={(b) => picked(b, false)} onCancel={() => setAddingBus(null)} />
      )}
    </main>
  );
}
