import { t } from 'i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { TICKET_ENTRIES_ENABLED } from '@/config/features';
import { formatPaise } from '@/core/money';
import type { ShiftRow } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { DepositForm } from './DepositForm';
import { useNotify } from './Notify';

const signed = (paise: number): string => `${paise < 0 ? '−' : '+'}${formatPaise(Math.abs(paise))}`;

/** Difference = deposit − expected: short is danger, excess is warn, zero is settled; no deposit is neutral. */
function Difference({ row }: { row: ShiftRow }) {
  const d = row.differencePaise;
  if (row.deposit === null || d === null) {
    return (
      <div className="ds-shift__diff ds-shift__diff--neutral">
        <span>{t('admin.shift.notDeposited')}</span>
      </div>
    );
  }
  const [tone, text] =
    d === 0
      ? (['ok', t('admin.shift.settled')] as const)
      : d < 0
        ? (['danger', t('admin.shift.short', { amount: formatPaise(-d) })] as const)
        : (['warn', t('admin.shift.excess', { amount: formatPaise(d) })] as const);
  return (
    <div className={`ds-shift__diff ds-shift__diff--${tone}`} data-testid="shift-difference">
      <span>{t('admin.shift.difference')}</span>
      <span>{text}</span>
    </div>
  );
}

function ShiftCard({ row, date, today, onChanged }: { row: ShiftRow; date: string; today: string; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const notify = useNotify();
  const changed = row.changedSinceDepositPaise;
  return (
    <section className="ds-shifts__item" data-testid={`shift-${row.shift}`}>
      <div className="ds-shift">
        <div className="ds-shift__head">
          <h3 className="ds-shift__title">{t(`pass.${row.shift}`)}</h3>
          <span>
            <span className="ds-field__hint">{t('admin.shift.expected')} </span>
            <span className="ds-shift__expected" data-testid="shift-expected">
              {formatPaise(row.expectedPaise)}
            </span>
          </span>
        </div>
        {TICKET_ENTRIES_ENABLED && (
          <div className="ds-shift__row ds-shift__row--part" data-testid="shift-tickets">
            <span>{t('admin.shift.tickets')}</span>
            <b>{formatPaise(row.ticketsPaise)}</b>
          </div>
        )}
        <div className="ds-shift__row ds-shift__row--part" data-testid="shift-passes">
          <span>{t('admin.shift.passes')}</span>
          <b>{formatPaise(row.passesPaise)}</b>
        </div>
        {row.deposit && (
          <>
            <div className="ds-shift__row ds-shift__row--total" data-testid="shift-deposited">
              <span>{t('admin.shift.deposited')}</span>
              <b>{formatPaise(row.deposit.amountPaise)}</b>
            </div>
            {row.deposit.note && (
              <div className="ds-shift__row">
                <span>{t('admin.shift.noteLine', { note: row.deposit.note })}</span>
              </div>
            )}
          </>
        )}
        <Difference row={row} />
        {changed !== null && changed !== 0 && <p className="ds-shift__changed">{t('admin.shift.changed', { amount: signed(changed) })}</p>}
      </div>
      <div className="ds-shifts__action">
        {notice && (
          <p className="ds-field__hint" role="status">
            {notice}
          </p>
        )}
        <button type="button" className="ds-btn ds-btn--secondary ds-btn--block" onClick={() => setEditing(true)}>
          {t(row.deposit ? 'admin.shift.correct' : 'admin.shift.record')}
        </button>
        {editing && (
          <DepositForm
            date={date}
            today={today}
            row={row}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              setNotice(null);
              notify(t(row.deposit ? 'admin.saved.depositCorrected' : 'admin.saved.deposit'));
              onChanged();
            }}
            onConflict={() => {
              setEditing(false);
              setNotice(t('admin.shift.exists'));
              onChanged();
            }}
          />
        )}
      </div>
    </section>
  );
}

/** Morning and Evening for one day: expected (tickets + vehicle passes), deposited, difference. Admin only. */
export function ShiftSummary({ date, today, version = 0 }: { date: string; today: string; version?: number }) {
  const repo = useAdminRepo();
  const load = useCallback(() => repo.shifts(date), [repo, date]);
  const { state, reload, refresh } = useAdminLoad(load);
  // The records under the figures changed (a pass was corrected): load them again, keeping the old ones on screen meanwhile.
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    refresh();
  }, [version, refresh]);
  return (
    <section className="ds-section" aria-labelledby="shift-summary-title">
      <div className="ds-section__head">
        <h2 id="shift-summary-title" className="ds-section__title">
          {t('admin.shift.title')}
        </h2>
      </div>
      {state.status === 'loading' && (
        <div className="ds-empty ds-empty--plain" role="status">
          <p className="ds-empty__body">{t('admin.loading')}</p>
        </div>
      )}
      {state.status === 'failed' && (
        // Its own words: the day's list beside it already says "needs internet", once.
        <div className="ds-banner ds-banner--neutral app-notice" role="status">
          <Icon name="info" />
          <span className="app-grow">{t('admin.shift.notLoaded')}</span>
          <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={reload}>
            {t('admin.shift.tryAgain')}
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <div className="ds-shifts">
          {state.data.shifts.map((row) => (
            <ShiftCard key={`${state.data.date}-${row.shift}`} row={row} date={state.data.date} today={today} onChanged={refresh} />
          ))}
        </div>
      )}
    </section>
  );
}
