import { t } from 'i18next';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useServices } from '@/app/services';
import { BackHeader } from '@/components/BackHeader';
import { Icon } from '@/components/Icon';
import { VoidDialog } from '@/components/VoidDialog';
import { dayMonthYear, istTime } from '@/core/display';
import { DayLockedError } from '@/core/errors';
import { formatPaise } from '@/core/money';
import type { Pass, SyncState } from '@/db/schema';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import { createPassRepo } from '@/repos/passRepo';
import { useDutyOfficer } from '@/state/useDutyOfficer';
import { usePassRecord } from '@/state/usePassRecord';
import { syncScheduler } from '@/sync/syncScheduler';

const STATUS: Record<SyncState, { key: string; cls: string }> = {
  pending: { key: 'counter.statusPending', cls: 'app-status--wait' },
  synced: { key: 'counter.statusSynced', cls: 'app-status--ok' },
  needsAdmin: { key: 'counter.statusNeedsAdmin', cls: 'app-status--admin' },
};

function PassCard({ pass }: { pass: Pass }) {
  const struck = pass.isVoided ? 'app-struck' : undefined;
  const status = pass.isVoided ? { key: 'counter.statusVoided', cls: 'app-status--muted' } : STATUS[pass.syncState];
  return (
    <>
      <div className="ds-card ds-card--detail">
        <div className="app-header-row">
          <span className={struck ? `app-reg ${struck}` : 'app-reg'}>{pass.regNoSnapshot ?? vehicleTypeLabel(pass.vehicleTypeNameSnapshot)}</span>
          <span className="app-chips">
            {pass.feeDiffers && <span className="ds-flag ds-flag--warn">{t('pass.feeDiffers')}</span>}
            {pass.isVoided && <span className="ds-flag ds-flag--neutral">{t('pass.voidedChip')}</span>}
          </span>
        </div>
        <div className="ds-fields-2 ds-fields-2--stack">
          <div className="ds-stat" data-testid="pass-detail-type">
            <span className="ds-stat__label">{t('pass.typeLabel')}</span>
            <span className={struck ? `ds-stat__value ${struck}` : 'ds-stat__value'}>{vehicleTypeLabel(pass.vehicleTypeNameSnapshot)}</span>
          </div>
          <div className="ds-stat" data-testid="pass-detail-fee">
            <span className="ds-stat__label">{t('pass.feeLabel')}</span>
            <span className={struck ? `ds-stat__value ds-stat__value--xl ${struck}` : 'ds-stat__value ds-stat__value--xl'}>{formatPaise(pass.feePaise)}</span>
          </div>
        </div>
      </div>

      <dl className="ds-dl">
        <div>
          <dt>{t('detail.date')}</dt>
          <dd>{dayMonthYear(pass.businessDate)}</dd>
        </div>
        <div>
          <dt>{t('detail.time')}</dt>
          <dd>{istTime(pass.deviceCreatedAt)}</dd>
        </div>
        <div>
          <dt>{t('pass.shiftLabel')}</dt>
          <dd>{t(`pass.${pass.shift}`)}</dd>
        </div>
        <div>
          <dt>{t('detail.recordedBy')}</dt>
          <dd>{pass.officerNameSnapshot}</dd>
        </div>
        <div>
          <dt>{t('detail.status')}</dt>
          <dd className={status.cls}>{t(status.key)}</dd>
        </div>
        {pass.isVoided && pass.voidReason && (
          <div>
            <dt>{t('detail.voidReason')}</dt>
            <dd>{pass.voidReason}</dd>
          </div>
        )}
      </dl>
    </>
  );
}

/** One pass: details, and Void pass (with a reason) while it is from today (IST) and not voided. */
export default function PassDetailScreen() {
  const { id = '' } = useParams();
  const { db, duty } = useServices();
  const navigate = useNavigate();
  const passes = useMemo(() => createPassRepo(db), [db]);
  const officer = useDutyOfficer(duty);
  const { pass, today, reload } = usePassRecord(db, id);
  const [voiding, setVoiding] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The repo said the day is closed (IST midnight passed while this page was open). */
  const [locked, setLocked] = useState(false);

  async function voidIt(reason: string) {
    if (!officer) return;
    setFailed(false);
    try {
      await passes.voidPass(id, reason, officer.id);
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
    void navigate('/pass', { replace: true });
  }

  const closed = !!pass && !pass.isVoided && (locked || pass.businessDate !== today);
  const voidable = !!pass && !pass.isVoided && !closed && !!officer;

  return (
    <main className="ds-root app-screen">
      <BackHeader title={t('pass.detailTitle')} backTo="/pass" />

      <div className="app-column app-body app-grow">
        {pass === null && <p className="ds-field__hint app-empty">{t('pass.notFound')}</p>}
        {pass && (
          <>
            <PassCard pass={pass} />
            {closed && (
              <div className="ds-banner ds-banner--neutral" role="status">
                <Icon name="lock" />
                <span>{t('detail.closed')}</span>
              </div>
            )}
            {pass.syncState === 'needsAdmin' && (
              <div className="ds-banner ds-banner--danger" role="alert">
                <Icon name="alert-triangle" />
                <span>
                  <span className="ds-banner__title">{t('detail.needsAdminTitle')}</span>
                  {t('pass.needsAdmin')}
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {voidable && (
        <footer className="app-footer app-footer--add">
          <div className="app-column app-actions">
            <button type="button" className="ds-btn ds-btn--danger" onClick={() => setVoiding(true)}>
              {t('pass.void')}
            </button>
          </div>
        </footer>
      )}

      {voiding && pass && (
        <VoidDialog
          title={t('pass.voidTitle')}
          body={
            pass.regNoSnapshot === null
              ? t('pass.voidBodyNoReg', { type: vehicleTypeLabel(pass.vehicleTypeNameSnapshot), fee: formatPaise(pass.feePaise) })
              : t('pass.voidBody', { reg: pass.regNoSnapshot, type: vehicleTypeLabel(pass.vehicleTypeNameSnapshot), fee: formatPaise(pass.feePaise) })
          }
          confirmLabel={t('pass.void')}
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
