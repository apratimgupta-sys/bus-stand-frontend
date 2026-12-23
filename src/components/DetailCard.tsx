import { t } from 'i18next';
import { BusType } from '@/core/busType';
import { busTypeLabel, dayMonthYear, istTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { Entry, SyncState } from '@/db/schema';

const STATUS: Record<SyncState, { key: string; cls: string }> = {
  pending: { key: 'counter.statusPending', cls: 'app-status--wait' },
  synced: { key: 'counter.statusSynced', cls: 'app-status--ok' },
  needsAdmin: { key: 'counter.statusNeedsAdmin', cls: 'app-status--admin' },
};

/** Registration, route type, the two big numbers and the details list. Voided entries are struck through. */
export function DetailCard({ entry }: { entry: Entry }) {
  const inter = entry.busTypeSnapshot === BusType.Interstate;
  const struck = entry.isVoided ? 'app-struck' : undefined;
  const status = entry.isVoided ? { key: 'counter.statusVoided', cls: 'app-status--muted' } : STATUS[entry.syncState];

  return (
    <>
      <div className="ds-card ds-card--detail">
        <div className="app-header-row">
          <span className={struck ? `app-reg ${struck}` : 'app-reg'}>{entry.regNoSnapshot}</span>
          <span className="app-chips">
            <span className={inter ? 'ds-chip ds-chip--inter' : 'ds-chip ds-chip--intra'}>{busTypeLabel(entry.busTypeSnapshot)}</span>
            {entry.isVoided && <span className="ds-chip ds-chip--intra">{t('detail.voidedChip')}</span>}
          </span>
        </div>
        <div className="ds-fields-2 ds-fields-2--stack">
          <div className="ds-stat" data-testid="detail-tickets">
            <span className="ds-stat__label">{t('detail.ticketsLabel')}</span>
            <span className={struck ? `ds-stat__value ds-stat__value--xl ${struck}` : 'ds-stat__value ds-stat__value--xl'}>{entry.tickets}</span>
          </div>
          <div className="ds-stat" data-testid="detail-amount">
            <span className="ds-stat__label">{t('detail.amountLabel')}</span>
            <span className={struck ? `ds-stat__value ds-stat__value--xl ${struck}` : 'ds-stat__value ds-stat__value--xl'}>
              {formatPaise(entry.amountPaise)}
            </span>
          </div>
        </div>
      </div>

      <dl className="ds-dl">
        <div>
          <dt>{t('detail.date')}</dt>
          <dd>{dayMonthYear(entry.businessDate)}</dd>
        </div>
        <div>
          <dt>{t('detail.time')}</dt>
          <dd>{istTime(entry.deviceCreatedAt)}</dd>
        </div>
        <div>
          <dt>{t('detail.recordedBy')}</dt>
          <dd>{entry.officerNameSnapshot}</dd>
        </div>
        <div>
          <dt>{t('detail.status')}</dt>
          <dd className={status.cls}>{t(status.key)}</dd>
        </div>
        {entry.isVoided && entry.voidReason && (
          <div>
            <dt>{t('detail.voidReason')}</dt>
            <dd>{entry.voidReason}</dd>
          </div>
        )}
      </dl>
    </>
  );
}
