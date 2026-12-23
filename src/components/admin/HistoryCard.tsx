import { t } from 'i18next';
import { useCallback } from 'react';
import { dayMonthTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import type { AuditRow } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { LoadGate } from './LoadGate';

/** Which audit values each kind of record shows, and the words for them. */
const FIELDS = {
  entry: [
    ['regNoSnapshot', 'field_regNoSnapshot'],
    ['tickets', 'field_tickets'],
    ['amountPaise', 'field_amountPaise'],
  ],
  pass: [
    ['regNoSnapshot', 'field_vehicleReg'],
    ['vehicleTypeNameSnapshot', 'field_vehicleTypeNameSnapshot'],
    ['feePaise', 'field_feePaise'],
  ],
} as const;

const MONEY = new Set(['amountPaise', 'feePaise']);

function show(field: string, v: unknown): string {
  if (MONEY.has(field) && typeof v === 'number') return formatPaise(v);
  return field === 'vehicleTypeNameSnapshot' ? vehicleTypeLabel(String(v)) : String(v);
}

/** "Tickets: 45 → 40", or "Tickets: 42" when there was no earlier value (a creation). */
function changeLines(row: AuditRow, kind: Kind): string[] {
  const lines: string[] = [];
  for (const [f, label] of FIELDS[kind]) {
    if (!(f in row.newValues)) continue;
    const field = t(`admin.history.${label}`);
    const to = show(f, row.newValues[f]);
    lines.push(f in row.oldValues ? t('admin.history.change', { field, from: show(f, row.oldValues[f]), to }) : t('admin.history.value', { field, to }));
  }
  return lines;
}

/** Newest first by time, then by id, whatever order the server sent. */
const newestFirst = (rows: AuditRow[]): AuditRow[] => [...rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id);

function Item({ row, kind }: { row: AuditRow; kind: Kind }) {
  const who = row.officerName ?? (row.actorRole === 'Admin' ? t('admin.history.admin') : t('admin.history.counter'));
  return (
    <li className="app-history__item" data-testid={`history-item-${row.id}`}>
      <span className="app-history__action" data-testid="history-action">
        {t(`admin.history.${row.action}`, { defaultValue: row.action })}
      </span>
      {changeLines(row, kind).map((line) => (
        <span key={line} className="app-history__line">
          {line}
        </span>
      ))}
      {row.reason ? <span className="app-history__line">{t('admin.history.reason', { reason: row.reason })}</span> : null}
      <span className="ds-field__hint">{t('admin.history.who', { when: dayMonthTime(new Date(row.at)), who })}</span>
    </li>
  );
}

type Kind = 'entry' | 'pass';

/** Every recorded change to one entry (or pass), newest first. Sits under the form in its dialog. */
export function HistoryCard({ entryId, kind = 'entry' }: { entryId: string; kind?: Kind }) {
  const repo = useAdminRepo();
  const load = useCallback(() => (kind === 'pass' ? repo.passHistory(entryId) : repo.entryHistory(entryId)), [repo, entryId, kind]);
  const { state, reload } = useAdminLoad(load);
  return (
    <section className="ds-dialog__section ds-stack" aria-labelledby={`history-${entryId}`}>
      <h3 id={`history-${entryId}`} className="ds-section__title">
        {t('admin.history.title')}
      </h3>
      <LoadGate state={state} onRetry={reload}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="ds-field__hint">{t('admin.history.empty')}</p>
          ) : (
            <ol className="app-history">
              {newestFirst(rows).map((r) => (
                <Item key={r.id} row={r} kind={kind} />
              ))}
            </ol>
          )
        }
      </LoadGate>
    </section>
  );
}
