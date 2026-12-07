import { t } from 'i18next';
import { Link } from 'react-router';
import { busTypeLabel, istTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { Entry } from '@/db/schema';
import { StatusGlyph } from './StatusGlyph';

/** Today's entries, newest first. The whole row opens the entry; voided rows stay, struck through. */
export function EntriesList({ entries }: { entries: Entry[] }) {
  if (entries.length === 0) {
    return (
      <div className="ds-card app-empty">
        <p className="ds-field__hint">{t('counter.emptyToday')}</p>
      </div>
    );
  }
  return (
    <>
      <div className="ds-list">
        {entries.map((e) => (
          <Link
            key={e.id}
            to={`/entry/${e.id}`}
            data-testid={`entry-row-${e.id}`}
            className={e.isVoided ? 'ds-row ds-row--void' : 'ds-row'}
          >
            <span className="ds-row__time">{istTime(e.deviceCreatedAt)}</span>
            <span className="ds-row__main">
              <span className="ds-row__title">{e.regNoSnapshot}</span>
              <span className="ds-row__meta">
                {t('counter.entryLine', { type: busTypeLabel(e.busTypeSnapshot), tickets: t('counter.ticketsCount', { count: e.tickets }) })}
              </span>
            </span>
            <span className="ds-row__figure">{formatPaise(e.amountPaise)}</span>
            {e.isVoided ? <span className="app-voidchip">{t('counter.voidChip')}</span> : <StatusGlyph state={e.syncState} />}
          </Link>
        ))}
      </div>
      <p className="app-legend">{t('counter.legend')}</p>
    </>
  );
}
