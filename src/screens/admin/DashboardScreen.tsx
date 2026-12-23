import { t } from 'i18next';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { bucketLabel, bucketSpan } from '@/admin/dashboard/buckets';
import { createDashboardApi, type DashboardResponse } from '@/admin/dashboard/dashboardApi';
import { isEmpty, useDashboardQuery } from '@/admin/dashboard/useDashboardQuery';
import { createFeesApi } from '@/api/feesApi';
import { useServices } from '@/app/services';
import { AdminNotices } from '@/components/admin/AdminNotices';
import { AdminPage } from '@/components/admin/AdminPage';
import { DepositsTable } from '@/components/admin/dashboard/DepositsTable';
import { FilterBar, type FilterOption } from '@/components/admin/dashboard/FilterBar';
import { IssuesList } from '@/components/admin/dashboard/IssuesList';
import { OfficersTable } from '@/components/admin/dashboard/OfficersTable';
import { RangeBar } from '@/components/admin/dashboard/RangeBar';
import { StatTiles } from '@/components/admin/dashboard/StatTiles';
import { TableCard } from '@/components/admin/dashboard/TableCard';
import { LoadGate } from '@/components/admin/LoadGate';
import { NotifyProvider, useNotify } from '@/components/admin/Notify';
import { ChartCard } from '@/components/charts/ChartCard';
import { type ChartCat, HBarChart, HBarTable } from '@/components/charts/HBarChart';
import { HourChart, HourTable } from '@/components/charts/HourChart';
import { SmallMultiples, SmallMultiplesTable } from '@/components/charts/TimeChart';
import { SignOutButton } from '@/components/SignOutButton';
import { TICKET_ENTRIES_ENABLED } from '@/config/features';
import { formatCount } from '@/core/display';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useOnline } from '@/state/useOnline';

const passesText = (n: number) => t('admin.dashboard.passes', { count: n, n: formatCount(n) });

/** Skeleton blocks in the cards of the first load. */
function SkeletonCards() {
  const c = (k: string) => t(`admin.dashboard.charts.${k}`);
  const block = (title: string, wide = false) => (
    <div key={title} className={wide ? 'ds-chartgrid__wide' : undefined}>
      <TableCard title={title} dim={false}>
        <span className="ds-skeleton ds-skeleton--block" />
      </TableCard>
    </div>
  );
  return (
    <div className="ds-chartgrid" role="status" aria-label={t('admin.dashboard.loadingLabel')}>
      {block(c('time'), true)}
      {block(c('byType'))}
      {block(c('byHour'))}
      {block(t('admin.dashboard.tables.deposits'), true)}
      {block(t('admin.dashboard.tables.officers'))}
      {block(t('admin.dashboard.tables.issues'))}
    </div>
  );
}

/** The charts and tables of one summary. Colour follows the vehicle type (its place in the fee list), not its rank in the range. */
function Cards({ data, dim, typeOrder, depositsIgnore, onBucket }: { data: DashboardResponse; dim: boolean; typeOrder: string[]; depositsIgnore: boolean; onBucket?: (index: number) => void }) {
  const c = (k: string) => t(`admin.dashboard.charts.${k}`);
  const labels = data.series.map((s) => bucketLabel(s.start, data.bucket, data));
  const series = [
    { values: data.series.map((s) => s.collectionPaise), valueLabel: c('collection'), format: 'rupees' as const, variant: 'bars' as const },
    { values: data.series.map((s) => s.passes), valueLabel: c('passes'), format: 'count' as const, variant: 'line' as const },
  ];
  const known = typeOrder.length > 0 ? typeOrder : data.byType.map((x) => x.vehicleTypeId).sort();
  const cat = (id: string): ChartCat => {
    const i = known.indexOf(id);
    return i >= 0 && i < 6 ? ((i + 1) as ChartCat) : 'other';
  };
  const types = data.byType.map((x) => ({ label: vehicleTypeLabel(x.name), value: x.collectionPaise, sub: passesText(x.passes), subValue: formatCount(x.passes), cat: cat(x.vehicleTypeId) }));
  const hours = data.byHour.map((h) => ({ hour: h.hour, value: h.passes }));
  const frame = (wide: boolean, node: React.ReactNode) => <div className={wide ? 'ds-chartgrid__wide' : undefined}>{node}</div>;
  const card = (title: string, table: React.ReactNode, chart: React.ReactNode, empty: boolean) => (
    <ChartCard title={title} table={table} empty={empty} emptyText={t('admin.dashboard.empty')} dim={dim}>
      {chart}
    </ChartCard>
  );
  const dateHeader = c(data.bucket === 'day' ? 'date' : data.bucket);
  return (
    <div className="ds-chartgrid">
      {frame(
        true,
        card(c('time'), <SmallMultiplesTable labels={labels} series={series} labelHeader={dateHeader} />, <SmallMultiples labels={labels} series={series} onSelect={onBucket} />, data.series.length === 0),
      )}
      {frame(false, card(c('byType'), <HBarTable data={types} valueLabel={c('collection')} subLabel={c('passes')} />, <HBarChart data={types} valueLabel={c('collection')} />, types.length === 0))}
      {frame(false, card(c('byHour'), <HourTable data={hours} valueLabel={c('passes')} />, <HourChart data={hours} valueLabel={c('passes')} />, data.kpis.passes === 0))}
      {frame(true, <DepositsTable rows={data.deposits} dim={dim} ignoresFilters={depositsIgnore} />)}
      {frame(false, <OfficersTable rows={data.byOfficer} dim={dim} />)}
      {frame(false, <IssuesList issues={data.issues} voids={data.kpis.voids} feeDiffers={data.kpis.feeDiffers} dim={dim} />)}
    </div>
  );
}

function Dashboard() {
  const notify = useNotify();
  const navigate = useNavigate();
  const online = useOnline();
  const { auth } = useServices();
  const repo = useAdminRepo();
  const dash = useMemo(() => createDashboardApi(auth.api), [auth.api]);
  const fees = useMemo(() => createFeesApi(auth.api), [auth.api]);
  const { filter, setFilter, data, state, failure, retry, todayIst } = useDashboardQuery();
  const typeList = useAdminLoad(useCallback(() => fees.list(), [fees]));
  const officerList = useAdminLoad(useCallback(() => repo.officers(), [repo]));
  const [busy, setBusy] = useState(false);

  // The old figures stay on screen, dimmed, while a changed filter loads.
  const [kept, setKept] = useState<DashboardResponse | null>(null);
  if (data && data !== kept) setKept(data);
  const shown = data ?? (state === 'loading' ? kept : null);
  const dim = data === null && shown !== null;

  // A connection that comes back loads what could not be loaded.
  useEffect(() => {
    if (online && state === 'offline') retry();
    // retry is stable; only a change of `online` should trigger it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  const types = useMemo<FilterOption[] | null>(
    () => (typeList.state.status === 'ready' ? [...typeList.state.data.types].sort((a, b) => a.sortOrder - b.sortOrder).map((x) => ({ id: x.id, name: vehicleTypeLabel(x.name) })) : null),
    [typeList.state],
  );
  const officers = useMemo<FilterOption[] | null>(
    () => (officerList.state.status === 'ready' ? officerList.state.data.map((o) => ({ id: o.id, name: o.name })) : null),
    [officerList.state],
  );
  const filtered = filter.types.length > 0 || filter.shift !== null || filter.officers.length > 0;
  const depositsIgnore = filter.types.length > 0 || filter.officers.length > 0;

  async function download() {
    setBusy(true);
    const r = await dash.exportCsv(filter);
    setBusy(false);
    notify(r.ok ? t('admin.dashboard.filters.downloaded', { name: r.value.filename }) : r.failure === 'offline' ? t('admin.needsInternet') : t('admin.dashboard.filters.downloadFailed'));
  }

  function openBucket(index: number) {
    const s = shown?.series[index];
    if (!s || !shown) return;
    if (shown.bucket === 'day') void navigate(`/admin/passes?date=${s.start}`);
    else setFilter({ range: 'custom', ...bucketSpan(s.start, shown.bucket, filter) });
  }

  const body = () => {
    if (state === 'error' || (state === 'offline' && online)) {
      return (
        <LoadGate state={{ status: 'failed', failure: failure ?? 'offline' }} onRetry={retry}>
          {() => null}
        </LoadGate>
      );
    }
    if (shown && isEmpty(shown)) {
      return (
        <div className="ds-empty" role="status">
          <p className="ds-empty__body">{t(filtered ? 'admin.dashboard.emptyFiltered' : 'admin.dashboard.empty')}</p>
        </div>
      );
    }
    if (!shown) return state === 'offline' ? null : (
      <>
        <StatTiles data={null} dim={false} depositsIgnoreFilters={false} tickets={TICKET_ENTRIES_ENABLED} />
        <SkeletonCards />
      </>
    );
    return (
      <>
        <StatTiles data={shown} dim={dim} depositsIgnoreFilters={depositsIgnore} tickets={TICKET_ENTRIES_ENABLED} />
        <Cards data={shown} dim={dim} typeOrder={types?.map((x) => x.id) ?? []} depositsIgnore={depositsIgnore} onBucket={dim ? undefined : openBucket} />
        {dim && (
          <p className="app-sr-only" role="status">
            {t('admin.dashboard.refreshing')}
          </p>
        )}
      </>
    );
  };

  return (
    <AdminPage
      title={t('admin.dashboard.title')}
      actions={
        <>
          <Link to="/settings" className="ds-btn ds-btn--on-dark ds-btn--sm">
            {t('admin.settingsLink')}
          </Link>
          <Link to={TICKET_ENTRIES_ENABLED ? '/admin/manage/buses' : '/admin/manage/vehicles'} className="ds-btn ds-btn--on-dark ds-btn--sm">
            {t('admin.manageButton')}
          </Link>
          <SignOutButton className="ds-btn--on-dark ds-btn--sm" />
        </>
      }
    >
      <AdminNotices />
      <div className="ds-stack">
        <RangeBar filter={filter} todayIst={todayIst} onPreset={(range) => setFilter({ range })} onCustom={(from, to) => setFilter({ range: 'custom', from, to })} />
        <FilterBar filter={filter} types={types} officers={officers} onChange={setFilter} onDownload={() => void download()} downloadDisabled={!online || busy || state === 'offline'} />
      </div>
      {body()}
    </AdminPage>
  );
}

/** Admin home: the numbers of any period at a glance, with drill-downs to the Daily record. Online only. */
export default function DashboardScreen() {
  return (
    <NotifyProvider>
      <Dashboard />
    </NotifyProvider>
  );
}
