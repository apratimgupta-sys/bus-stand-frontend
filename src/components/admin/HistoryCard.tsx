import { t } from 'i18next';
import { useCallback } from 'react';
import { dayMonthTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { AuditRow } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { LoadGate } from './LoadGate';

const FIELDS = ['regNoSnapshot', 'tickets', 'amountPaise'] as const;

function show(field: (typeof FIELDS)[number], v: unknown): string {
  return field === 'amountPaise' && typeof v === 'number' ? formatPaise(v) : String(v);
}

/** "Tickets: 45 → 40", or "Tickets: 42" when there was no earlier value (a creation). */
function changeLines(row: AuditRow): string[] {
  const lines: string[] = [];
  for (const f of FIELDS) {
    if (!(f in row.newValues)) continue;
    const field = t(`admin.history.field_${f}`);
    const to = show(f, row.newValues[f]);
    lines.push(f in row.oldValues ? t('admin.history.change', { field, from: show(f, row.oldValues[f]), to }) : t('admin.history.value', { field, to }));
  }
  return lines;
}

/** Newest first by time, then by id, whatever order the server sent. */
const newestFirst = (rows: AuditRow[]): AuditRow[] => [...rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id);

function Item({ row }: { row: AuditRow }) {
  const who = row.officerName ?? (row.actorRole === 'Admin' ? t('admin.history.admin') : t('admin.history.counter'));
  return (
    <li className="app-history__item" data-testid={`history-item-${row.id}`}>
      <span className="app-history__action" data-testid="history-action">
        {t(`admin.history.${row.action}`, { defaultValue: row.action })}
      </span>
      {changeLines(row).map((line) => (
        <span key={line} className="app-history__line">
          {line}
        </span>
      ))}
      {row.reason ? <span className="app-history__line">{t('admin.history.reason', { reason: row.reason })}</span> : null}
      <span className="ds-field__hint">{t('admin.history.who', { when: dayMonthTime(new Date(row.at)), who })}</span>
    </li>
  );
}

/** Every recorded change to one entry, newest first. */
export function HistoryCard({ entryId }: { entryId: string }) {
  const repo = useAdminRepo();
  const load = useCallback(() => repo.entryHistory(entryId), [repo, entryId]);
  const { state, reload } = useAdminLoad(load);
  return (
    <section className="ds-card ds-card--pad app-stack" aria-labelledby={`history-${entryId}`}>
      <h2 id={`history-${entryId}`} className="app-sectiontitle">
        {t('admin.history.title')}
      </h2>
      <LoadGate state={state} onRetry={reload}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="ds-field__hint">{t('admin.history.empty')}</p>
          ) : (
            <ol className="app-history">
              {newestFirst(rows).map((r) => (
                <Item key={r.id} row={r} />
              ))}
            </ol>
          )
        }
      </LoadGate>
    </section>
  );
}
