import { t } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { DialogActions, useDialogBusy } from '@/components/Dialog';
import { amountError, ticketsError } from '@/core/entryInput';
import { paiseToInput } from '@/core/display';
import { MAX_REASON } from '@/core/limits';
import { formatPaise } from '@/core/money';
import type { AdminEntry, AdminFailure, AdminResult, EntryChanges } from '@/repos/adminRepo';
import { BusPicker, type PickedBus } from './BusPicker';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useWriteGate } from './useWriteGate';

export interface CorrectionActions {
  save: (changes: EntryChanges, reason: string) => Promise<AdminResult<unknown>>;
  voidIt: (reason: string) => Promise<AdminResult<unknown>>;
  /** The server accepted the change (`saved`) or the void (`voided`). */
  onDone: (what: 'saved' | 'voided') => void;
  /** Someone else changed the entry: load it again. */
  onConflict?: () => void;
  /** Cancel: close without saving. */
  onCancel: () => void;
}

const pickedFrom = (e: AdminEntry): PickedBus => ({ id: e.busId, regNo: e.regNoSnapshot, busType: e.busTypeSnapshot });

/** Bus, tickets and amount of one entry, a required reason. Lives in a form dialog: its buttons go to the dialog's footer. */
export function CorrectionForm({ entry, actions }: { entry: AdminEntry; actions: CorrectionActions }) {
  const [bus, setBus] = useState<PickedBus>(pickedFrom(entry));
  const [tickets, setTickets] = useState(String(entry.tickets));
  // Typed in rupees; only parseRupeesToPaise (through amountError) turns it into paise.
  const [amount, setAmount] = useState(paiseToInput(entry.amountPaise));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ kind: 'save' | 'void'; why: AdminFailure } | null>(null);
  const gate = useWriteGate();
  const inFlight = useRef(false); // set synchronously: a second click before re-render must not send twice
  const alive = useRef(true);
  const last = useRef<'save' | 'void'>('save');
  useDialogBusy(busy);
  const ids = { form: useId(), tickets: useId(), ticketsErr: useId(), amount: useId(), amountErr: useId(), preview: useId(), reason: useId(), reasonHelp: useId() };

  // The entry was loaded again (after a conflict): show what the server holds now. The reason and the message stay.
  const [seen, setSeen] = useState(entry.updatedAt);
  if (seen !== entry.updatedAt) {
    setSeen(entry.updatedAt);
    setBus(pickedFrom(entry));
    setTickets(String(entry.tickets));
    setAmount(paiseToInput(entry.amountPaise));
  }

  // StrictMode runs effect, cleanup, effect: the body must set the flag back to true.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const tk = ticketsError(tickets, t);
  const am = amountError(amount, t);
  const trimmed = reason.trim();
  const nul = reason.includes('\u0000');
  const reasonOk = trimmed.length > 0 && trimmed.length <= MAX_REASON && !nul;

  const changes: EntryChanges = {};
  if (bus.id !== entry.busId) changes.busId = bus.id;
  if (tk.value !== null && tk.value !== entry.tickets) changes.tickets = tk.value;
  if (am.value !== null && am.value !== entry.amountPaise) changes.amountPaise = am.value;
  const changed = Object.keys(changes).length > 0;
  const valuesOk = tk.value !== null && am.value !== null;
  const canSave = reasonOk && changed && valuesOk && !busy && !gate.blocked;
  const canVoid = reasonOk && !busy && !gate.blocked;

  async function run(kind: 'save' | 'void') {
    if (inFlight.current) return;
    inFlight.current = true;
    last.current = kind;
    setBusy(true);
    setFailure(null);
    gate.clear();
    try {
      const result = kind === 'save' ? await actions.save(changes, trimmed) : await actions.voidIt(trimmed);
      if (!alive.current) return;
      if (result.ok) {
        actions.onDone(kind === 'save' ? 'saved' : 'voided');
      } else if (result.failure === 'offline') {
        gate.setNetFail(true);
      } else if (result.failure === 'starting') {
        gate.setStarting(true);
      } else {
        setFailure({ kind, why: result.failure });
        if (result.failure === 'conflict') actions.onConflict?.();
      }
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const message =
    failure?.why === 'notFound'
      ? t('admin.entry.notFound')
      : failure?.why === 'conflict'
        ? t('admin.entry.conflict')
        : failure?.why === 'validation'
          ? t('admin.entry.rejected')
          : failure?.why === 'other'
            ? t(failure.kind === 'void' ? 'admin.voidFailed' : 'admin.saveFailed')
            : null;

  return (
    <form
      id={ids.form}
      className="ds-stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void run('save');
      }}
    >
      <BusPicker selected={bus} onSelect={setBus} />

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
            value={tickets}
            onChange={(e) => setTickets(e.target.value)}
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
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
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

      <div className="ds-field">
        <label htmlFor={ids.reason} className="ds-label">
          {t('admin.entry.reasonLabel')}
        </label>
        <textarea
          id={ids.reason}
          className="ds-input ds-textarea"
          rows={3}
          maxLength={MAX_REASON}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-invalid={nul ? true : undefined}
          aria-describedby={ids.reasonHelp}
        />
        {nul ? (
          <p id={ids.reasonHelp} className="ds-field__error" role="alert">
            {t('admin.entry.errReasonChars')}
          </p>
        ) : (
          <p id={ids.reasonHelp} className="ds-field__hint">
            {t('admin.entry.reasonHelper')}
          </p>
        )}
      </div>

      {gate.netFail && <OfflineNotice onRetry={() => void run(last.current)} />}
      {gate.starting && <StartingNotice saving onRetry={() => void run(last.current)} />}
      {message && (
        <p className="ds-field__error" role="alert">
          {message}
        </p>
      )}

      <DialogActions>
        <button type="button" className="ds-btn ds-btn--danger" onClick={() => void run('void')} disabled={!canVoid}>
          {t('admin.entry.voidEntry')}
        </button>
        <button type="button" className="ds-btn ds-btn--secondary" onClick={actions.onCancel} disabled={busy}>
          {t('admin.entry.cancel')}
        </button>
        <button type="submit" form={ids.form} className="ds-btn ds-btn--primary" disabled={!canSave}>
          {t('admin.entry.save')}
        </button>
      </DialogActions>
    </form>
  );
}
