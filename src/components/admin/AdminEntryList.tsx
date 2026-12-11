import { t } from 'i18next';
import { Link } from 'react-router';
import { istTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { AdminEntry } from '@/repos/adminRepo';

/** Changed after the server first stored it (more than 2 seconds later, to ignore the write itself). */
export const wasEdited = (e: AdminEntry): boolean => Date.parse(e.updatedAt) - Date.parse(e.serverReceivedAt) > 2000;

export const entryHref = (id: string, date: string): string => `/admin/entry/${id}?date=${date}`;

/** VOIDED, EDITED and CHECK CLOCK marks. Words, not colour alone. */
export function EntryFlags({ entry }: { entry: AdminEntry }) {
  return (
    <span className="ds-flags">
      {entry.isVoided && <span className="ds-flag ds-flag--neutral">{t('admin.chipVoided')}</span>}
      {wasEdited(entry) && <span className="ds-flag ds-flag--accent">{t('admin.chipEdited')}</span>}
      {entry.clockSuspect && <span className="ds-flag ds-flag--warn">{t('admin.chipClock')}</span>}
    </span>
  );
}

/** One day's entries from the server, voided ones struck through. The whole row opens the correction. */
export function AdminEntryList({ entries, date }: { entries: AdminEntry[]; date: string }) {
  if (entries.length === 0) {
    return (
      <div className="ds-empty">
        <p className="ds-empty__body">{t('admin.emptyDay')}</p>
      </div>
    );
  }
  return (
    <div className="ds-list">
      {entries.map((e) => (
        <Link key={e.id} to={entryHref(e.id, date)} data-testid={`admin-row-${e.id}`} className={e.isVoided ? 'ds-row ds-row--void' : 'ds-row'}>
          <span className="ds-row__time">{istTime(e.deviceCreatedAt)}</span>
          <span className="ds-row__main">
            <span className="ds-row__title">{e.regNoSnapshot}</span>
            <span className="ds-row__meta">
              {t('admin.rowLine', { officer: e.officerNameSnapshot, tickets: t('counter.ticketsCount', { count: e.tickets }) })}
            </span>
          </span>
          <span className="ds-row__end">
            <span className="ds-row__figure">{formatPaise(e.amountPaise)}</span>
            <EntryFlags entry={e} />
          </span>
        </Link>
      ))}
    </div>
  );
}
