import { t } from 'i18next';
import { Link, Navigate } from 'react-router';
import { useServices } from '@/app/services';
import { ClockBanner } from '@/components/ClockBanner';
import { DutyLink } from '@/components/DutyLink';
import { Icon } from '@/components/Icon';
import { InstallBanner } from '@/components/InstallBanner';
import { TICKET_ENTRIES_ENABLED } from '@/config/features';
import { ModuleSwitch } from '@/components/ModuleSwitch';
import { PassList } from '@/components/PassList';
import { PassTotals } from '@/components/PassTotals';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SignOutButton } from '@/components/SignOutButton';
import { SyncBadge } from '@/components/SyncBadge';
import { dayMonth } from '@/core/display';
import { usePassDay } from '@/state/usePassDay';
import { useDutyOfficer } from '@/state/useDutyOfficer';

/** Vehicle Pass home: day totals (count and fees, per type and per shift), today's passes and New pass. */
export default function PassTodayScreen() {
  const { db, duty } = useServices();
  const day = usePassDay(db);
  const officer = useDutyOfficer(duty);

  // A pull switched the officer off while this screen was open: pick again.
  if (officer === null) return <Navigate to="/duty" replace />;

  return (
    <main className="ds-root app-screen">
      <ScreenHeader title={t('counter.todayTitle', { date: dayMonth(day.date) })} badge={<SyncBadge />}>
        <div className="app-header-row">
          {officer && <DutyLink name={officer.name} />}
          <div className="app-inline">
            <Link to="/settings" className="ds-btn ds-btn--secondary ds-btn--sm">
              {t('settings.link')}
            </Link>
            <SignOutButton />
          </div>
        </div>
      </ScreenHeader>

      <div className="app-column app-body">
        {TICKET_ENTRIES_ENABLED && <ModuleSwitch current="pass" />}
        <InstallBanner />
        <ClockBanner />
        {day.hasFees === false && (
          <div className="ds-banner ds-banner--info" role="status">
            <Icon name="clock" />
            <span>
              <span className="ds-banner__title">{t('pass.syncFees')}</span>
              {t('pass.syncFeesHelp')}
            </span>
          </div>
        )}
        {day.view && <PassTotals totals={day.view.totals} />}
        {day.view && <PassList passes={day.view.passes} />}
      </div>

      <footer className="app-footer">
        <div className="app-column">
          {day.hasFees === false ? (
            <button type="button" className="ds-btn ds-btn--primary ds-btn--block" disabled>
              <Icon name="plus" strokeWidth={2.4} />
              {t('pass.newPass')}
            </button>
          ) : (
            <Link to="/pass/new" className="ds-btn ds-btn--primary ds-btn--block">
              <Icon name="plus" strokeWidth={2.4} />
              {t('pass.newPass')}
            </Link>
          )}
        </div>
      </footer>
    </main>
  );
}
