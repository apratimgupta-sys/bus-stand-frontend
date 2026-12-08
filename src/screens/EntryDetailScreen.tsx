import { t } from 'i18next';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useServices } from '@/app/services';
import { BackHeader } from '@/components/BackHeader';
import { DetailCard } from '@/components/DetailCard';
import { Icon } from '@/components/Icon';
import { VoidDialog } from '@/components/VoidDialog';
import { DayLockedError } from '@/core/errors';
import { formatPaise } from '@/core/money';
import { createEntryRepo } from '@/repos/entryRepo';
import { useDutyOfficer } from '@/state/useDutyOfficer';
import { useEntryRecord } from '@/state/useEntryRecord';
import { syncScheduler } from '@/sync/syncScheduler';

/** One entry: details, and Edit / Void while it is from today (IST) and not voided. */
export default function EntryDetailScreen() {
  const { id = '' } = useParams();
  const { db, duty } = useServices();
  const navigate = useNavigate();
  const entries = useMemo(() => createEntryRepo(db), [db]);
  const officer = useDutyOfficer(duty);
  const { entry, today, reload } = useEntryRecord(db, id);
  const [voiding, setVoiding] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The repo said the day is closed (IST midnight passed while this page was open). */
  const [locked, setLocked] = useState(false);

  async function voidIt(reason: string) {
    if (!officer) return;
    setFailed(false);
    try {
      await entries.voidEntry(id, reason, officer.id);
    } catch (e) {
      if (e instanceof DayLockedError) {
        setLocked(true);
        setVoiding(false);
      } else {
        setFailed(true);
      }
      reload();
      return;
    }
    syncScheduler.nudge();
    void navigate('/', { replace: true });
  }

  const closed = !!entry && !entry.isVoided && (locked || entry.businessDate !== today);
  const editable = !!entry && !entry.isVoided && !closed && !!officer;

  return (
    <main className="ds-root app-screen">
      <BackHeader title={t('detail.title')} backTo="/" />

      <div className="app-column app-body app-grow">
        {entry === null && <p className="ds-field__hint app-empty">{t('entry.notFound')}</p>}
        {entry && (
          <>
            <DetailCard entry={entry} />
            {closed && (
              <div className="ds-banner ds-banner--neutral" role="status">
                <Icon name="lock" />
                <span>{t('detail.closed')}</span>
              </div>
            )}
            {entry.syncState === 'needsAdmin' && (
              <div className="ds-banner ds-banner--danger" role="alert">
                <Icon name="alert-triangle" />
                <span>
                  <span className="ds-banner__title">{t('detail.needsAdminTitle')}</span>
                  {t('detail.needsAdmin')}
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {editable && (
        <footer className="app-footer app-footer--add">
          <div className="app-column app-actions">
            <Link to={`/entry/${id}/edit`} className="ds-btn ds-btn--secondary">
              {t('detail.edit')}
            </Link>
            <button type="button" className="ds-btn ds-btn--danger" onClick={() => setVoiding(true)}>
              {t('detail.void')}
            </button>
          </div>
        </footer>
      )}

      {voiding && entry && (
        <VoidDialog
          title={t('detail.voidTitle')}
          body={t('detail.voidBody', {
            reg: entry.regNoSnapshot,
            tickets: t('counter.ticketsCount', { count: entry.tickets }),
            amount: formatPaise(entry.amountPaise),
          })}
          confirmLabel={t('detail.void')}
          failed={failed}
          onConfirm={voidIt}
          onCancel={() => {
            setVoiding(false);
            setFailed(false);
          }}
        />
      )}
    </main>
  );
}
