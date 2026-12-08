import { t } from 'i18next';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useServices } from '@/app/services';
import { ByBusList, ByBusSummaries } from '@/components/ByBusList';
import { ClockBanner } from '@/components/ClockBanner';
import { InstallBanner } from '@/components/InstallBanner';
import { ModuleSwitch } from '@/components/ModuleSwitch';
import { DutyLink } from '@/components/DutyLink';
import { EntriesList } from '@/components/EntriesList';
import { Icon } from '@/components/Icon';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SegmentedControl } from '@/components/SegmentedControl';
import { ShiftTotals } from '@/components/ShiftTotals';
import { SignOutButton } from '@/components/SignOutButton';
import { StorageBanner } from '@/components/StorageBanner';
import { SyncBadge } from '@/components/SyncBadge';
import { TotalsCard } from '@/components/TotalsCard';
import { dayMonth } from '@/core/display';
import { useDay } from '@/state/useDay';
import { useDutyOfficer } from '@/state/useDutyOfficer';

type View = 'entries' | 'bus';

/**
 * Today: day totals and per-shift totals, the entries (or totals by bus) and the New entry button.
 * `?view=bus` shows By bus.
 */
export default function TodayScreen() {
  const { db, duty } = useServices();
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'bus' ? 'bus' : 'entries';
  const day = useDay(db);
  const officer = useDutyOfficer(duty);

  // A pull switched the officer off while Today was open: pick again.
  if (officer === null) return <Navigate to="/duty" replace />;

  const show = (v: View) => setParams(v === 'bus' ? { view: 'bus' } : {}, { replace: true });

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
        <ModuleSwitch current="entries" />
        <InstallBanner />
        <ClockBanner />
        <StorageBanner />
        {day.view &&
          (view === 'bus' ? (
            <ByBusSummaries view={day.view} />
          ) : (
            <>
              <TotalsCard view={day.view} />
              <ShiftTotals
                rows={day.view.byShift.map((r) => ({ shift: r.shift, count: r.entryCount, amountPaise: r.amountPaise }))}
                countLabel={(count) => t('counter.entryCount', { count })}
                testIdPrefix="entry-shift"
              />
            </>
          ))}
        <SegmentedControl<View>
          label={t('counter.today')}
          segments={[
            { key: 'entries', label: t('counter.tabEntries') },
            { key: 'bus', label: t('counter.tabByBus') },
          ]}
          value={view}
          onChange={show}
        />
        {day.view && (view === 'bus' ? <ByBusList view={day.view} /> : <EntriesList entries={day.view.entries} />)}
      </div>

      <footer className="app-footer">
        <div className="app-column">
          <Link to="/entry/new" className="ds-btn ds-btn--primary ds-btn--block">
            <Icon name="plus" strokeWidth={2.4} />
            {t('counter.newEntry')}
          </Link>
        </div>
      </footer>
    </main>
  );
}
