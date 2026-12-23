import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardResponse } from '@/admin/dashboard/dashboardApi';
import en from '@/i18n/en.json';
import { newAdminServer, PASS, renderAdmin, setOnline, setViewport, TODAY, useAdminClock } from '../../helpers/adminEnv';
import { BASE, type FakeAdminServer } from '../../helpers/fakeAdminServer';
import { VT } from '../../helpers/feeFixtures';
import { pathOf } from '../../helpers/counterEnv';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

const d = en.admin.dashboard;
const ISSUE_VOID = '0197c000-0000-7000-8000-0000000000f1';
const OFF = { a: '0193a000-0000-7000-8000-0000000000c1', b: '0193a000-0000-7000-8000-0000000000c2' };

const zero = { collectionPaise: 0, passes: 0, depositedPaise: 0, expectedPaise: 0, differencePaise: 0, shiftsNotDeposited: 0, voids: 0, feeDiffers: 0, ticketsPaise: 0 };
const days = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];

/** 27 Nov - 3 Dec: ₹48,250 from 410 passes (previous 20 - 26 Nov: ₹43,000 from 395), ₹45,000 deposited, ₹1,500 short, 3 shifts not deposited. */
function summary(over: Partial<DashboardResponse> = {}): DashboardResponse {
  return {
    from: '2026-11-27',
    to: TODAY,
    bucket: 'day',
    previous: { from: '2026-11-20', to: '2026-11-26' },
    ticketsIncluded: false,
    kpis: { ...zero, collectionPaise: 4_825_000, passes: 410, depositedPaise: 4_500_000, expectedPaise: 4_650_000, differencePaise: -150_000, shiftsNotDeposited: 3, voids: 2, feeDiffers: 1 },
    previousKpis: { ...zero, collectionPaise: 4_300_000, passes: 395 },
    series: days.map((start, i) => ({ start, collectionPaise: 600_000 + i * 120_000, passes: 50 + i * 4 })),
    byType: [
      { vehicleTypeId: VT.busInter, name: 'Bus (interstate)', passes: 120, collectionPaise: 2_400_000 },
      { vehicleTypeId: VT.car, name: 'Car', passes: 290, collectionPaise: 2_425_000 },
    ],
    byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, passes: hour >= 8 && hour <= 18 ? 40 : 0, collectionPaise: hour >= 8 && hour <= 18 ? 400_000 : 0 })),
    byOfficer: [
      { officerId: OFF.a, name: 'Rakesh Kumar', passes: 300, collectionPaise: 3_500_000 },
      { officerId: OFF.b, name: 'Sunita Devi', passes: 110, collectionPaise: 1_325_000 },
    ],
    deposits: [
      { date: '2026-12-03', shift: 'morning', expectedPaise: 1_000_000, depositedPaise: 850_000, differencePaise: -150_000 },
      { date: '2026-12-02', shift: 'evening', expectedPaise: 900_000, depositedPaise: 900_000, differencePaise: 0 },
      { date: '2026-12-02', shift: 'morning', expectedPaise: 800_000, depositedPaise: null, differencePaise: null },
    ],
    issues: [
      { passId: ISSUE_VOID, date: '2026-12-02', time: '14:20', regNo: 'JH01AB1234', type: 'Car', kind: 'void', feePaise: 5000, officer: 'Rakesh Kumar' },
      { passId: PASS.p2, date: '2026-12-03', time: '10:05', regNo: 'JH02BB2222', type: 'Bus (interstate)', kind: 'feeDiffers', feePaise: 12_000, officer: 'Sunita Devi' },
    ],
    ...over,
  };
}
const emptySummary = (): DashboardResponse => ({ ...summary(), kpis: zero, previousKpis: zero, series: days.map((start) => ({ start, collectionPaise: 0, passes: 0 })), byType: [], byOfficer: [], deposits: [], issues: [], byHour: summary().byHour.map((h) => ({ ...h, passes: 0, collectionPaise: 0 })) });

let server: FakeAdminServer;
let respond: (q: URLSearchParams) => Response | Promise<Response>;
let dashCalls: URLSearchParams[];
let csvCalls: URLSearchParams[];

beforeEach(() => {
  useAdminClock();
  setViewport(390);
  server = newAdminServer();
  dashCalls = [];
  csvCalls = [];
  respond = () => HttpResponse.json(summary());
  msw.use(
    http.get(`${BASE}/api/admin/dashboard`, ({ request }) => {
      const q = new URL(request.url).searchParams;
      dashCalls.push(q);
      return respond(q);
    }),
    http.get(`${BASE}/api/admin/passes/export`, ({ request }) => {
      csvCalls.push(new URL(request.url).searchParams);
      return new HttpResponse('﻿Date,Time\n', { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="passes_2026-11-27_2026-12-03.csv"' } });
    }),
    ...server.handlers,
  );
});
afterEach(() => {
  msw.resetHandlers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (navigator as { onLine?: boolean }).onLine;
});

const tile = (label: string) => within(screen.getByText(label, { selector: '.ds-stat__label' }).closest('.ds-stat') as HTMLElement);
const loaded = () => screen.findByText('₹48,250');
const click = (el: HTMLElement) => fireEvent.click(el);
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('dashboard: home and navigation', () => {
  it('/admin lands on the dashboard and the header marks Dashboard', async () => {
    const { router } = renderAdmin('/admin');
    expect(await screen.findByRole('heading', { level: 1, name: d.title })).toBeInTheDocument();
    await loaded();
    expect(pathOf(router)).toBe('/admin/dashboard');
    const nav = screen.getByRole('navigation', { name: d.navLabel });
    expect(within(nav).getByRole('link', { name: d.navDashboard })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: d.navDaily })).not.toHaveAttribute('aria-current');
  });

  it('the Daily record link opens today\'s record (ticket entries on), marked as current there', async () => {
    const { router } = renderAdmin('/admin/dashboard');
    await loaded();
    const link = within(screen.getByRole('navigation', { name: d.navLabel })).getByRole('link', { name: d.navDaily });
    expect(link).toHaveAttribute('href', `/admin?date=${TODAY}`);
    click(link);
    expect(await screen.findByRole('heading', { level: 1, name: en.admin.dailyRecord })).toBeInTheDocument();
    expect(pathOf(router)).toBe('/admin');
    const nav = screen.getByRole('navigation', { name: d.navLabel });
    expect(within(nav).getByRole('link', { name: d.navDaily })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: d.navDashboard })).not.toHaveAttribute('aria-current');
  });
});

describe('dashboard: figures', () => {
  it('the tiles show the formatted values and the change against the previous period', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    expect(screen.getByText('410')).toBeInTheDocument();
    expect(screen.getByText('₹45,000')).toBeInTheDocument();
    expect(tile(d.tiles.difference).getByText('Short ₹1,500')).toBeInTheDocument(); // the Short / excess tile says which, in words
    expect(screen.getByLabelText('Up 12% on the previous period')).toHaveTextContent('▲12%');
    expect(screen.getByLabelText('Up 3.8% on the previous period')).toHaveTextContent('▲3.8%');
    // the previous Deposited is 0: nothing to compare (Short / excess shows no percentage at all)
    const none = screen.getAllByLabelText(d.tiles.none);
    expect(none).toHaveLength(1);
    expect(none[0]).toHaveClass('ds-stat__delta--flat');
    expect(none[0]).toHaveTextContent('—');
    expect(screen.getAllByText('vs 20 Nov – 26 Nov')).toHaveLength(2);
    expect(screen.getByText('3 shifts not deposited')).toBeInTheDocument();
    expect(dashCalls[0]?.get('from')).toBe('2026-11-27'); // the default range is 7 days
    expect(dashCalls[0]?.get('to')).toBe(TODAY);
  });

  it('a down change is marked with the down glyph', async () => {
    respond = () => HttpResponse.json(summary({ previousKpis: { ...zero, collectionPaise: 5_000_000, passes: 395 } }));
    renderAdmin('/admin/dashboard');
    await loaded();
    expect(screen.getByLabelText('Down 3.5% on the previous period')).toHaveTextContent('▼3.5%');
  });

  it('with ticket entries counted a Tickets figure appears; without, none', async () => {
    respond = () => HttpResponse.json(summary({ ticketsIncluded: true, kpis: { ...summary().kpis, ticketsPaise: 1_200_000 } }));
    const view = renderAdmin('/admin/dashboard');
    await loaded();
    expect(screen.getByText('Tickets ₹12,000')).toBeInTheDocument();
    expect(screen.getByText('Expected ₹46,500')).toBeInTheDocument();
    view.unmount();
    respond = () => HttpResponse.json(summary());
    renderAdmin('/admin/dashboard');
    await loaded();
    expect(screen.queryByText(/^Tickets /)).toBeNull();
  });

  it('the cards show the charts, the deposits (short, settled, not deposited), the officers and the issues', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    for (const title of [d.charts.time, d.charts.byType, d.charts.byHour, d.tables.deposits, d.tables.officers, d.tables.issues]) {
      expect(screen.getByRole('region', { name: title })).toBeInTheDocument();
    }
    const deposits = within(screen.getByRole('region', { name: d.tables.deposits }));
    expect(within(deposits.getByTestId('deposit-2026-12-03-morning')).getByText('Short ₹1,500')).toHaveClass('ds-flag--danger');
    expect(within(deposits.getByTestId('deposit-2026-12-02-evening')).getByText('Settled')).toHaveClass('ds-flag--ok');
    expect(within(deposits.getByTestId('deposit-2026-12-02-morning')).getByText('Not deposited')).toHaveClass('ds-flag--neutral');
    const officers = within(screen.getByRole('region', { name: d.tables.officers }));
    expect(officers.getByText('Rakesh Kumar')).toBeInTheDocument();
    expect(officers.getByText('₹35,000')).toBeInTheDocument();
    const issues = within(screen.getByRole('region', { name: d.tables.issues }));
    expect(issues.getByText('2 voided, 1 fee differs')).toBeInTheDocument();
    expect(issues.getByText(d.tables.void)).toBeInTheDocument();
    expect(issues.getByText(d.tables.feeDiffers)).toBeInTheDocument();
  });

  it('a chart can be shown as a table', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    const card = within(screen.getByRole('region', { name: d.charts.byType }));
    click(card.getByRole('button', { name: en.chart.showTable }));
    expect(card.getByRole('row', { name: /Car/ })).toHaveTextContent('₹24,250');
    // Under the "Passes" heading the number stands alone.
    expect(within(card.getByRole('row', { name: /Car/ })).getByRole('cell', { name: '290' })).toBeInTheDocument();
    expect(card.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Category', d.charts.collection, d.charts.passes]);
  });

  it('Short / excess says short, excess or settled in words, with the previous period in words and no percentage', async () => {
    const kpis = (differencePaise: number) => ({ ...summary().kpis, differencePaise });
    const prevOf = (differencePaise: number) => ({ ...zero, differencePaise });
    const tileFor = async (now: number, before: number | null) => {
      respond = () => HttpResponse.json(summary({ kpis: kpis(now), ...(before === null ? { previous: null } : { previousKpis: prevOf(before) }) }));
      const view = renderAdmin('/admin/dashboard');
      await loaded();
      return { view, tile: tile(d.tiles.difference) };
    };
    let r = await tileFor(27_700, 0);
    expect(r.tile.getByText('Excess ₹277')).toBeInTheDocument();
    expect(r.tile.getByText('Last period: Settled')).toBeInTheDocument();
    r.view.unmount();
    r = await tileFor(0, 20_000);
    expect(r.tile.getByText(d.tables.settled)).toBeInTheDocument();
    expect(r.tile.getByText('Last period: Excess ₹200')).toBeInTheDocument();
    r.view.unmount();
    r = await tileFor(-150_000, -100_000); // the shortfall grew: no "Down 50%"
    expect(r.tile.getByText('Short ₹1,500')).toBeInTheDocument();
    expect(r.tile.getByText('Last period: Short ₹1,000')).toBeInTheDocument();
    expect(r.tile.queryByRole('img')).toBeNull();
    expect(r.tile.queryByText(/%/)).toBeNull();
    r.view.unmount();
    r = await tileFor(-150_000, null);
    expect(r.tile.queryByText(/Last period/)).toBeNull();
    expect(r.tile.getByText('—')).toBeInTheDocument();
  });

  it('the time series and busy hours tables match their data', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    const time = within(screen.getByRole('region', { name: d.charts.time }));
    click(time.getByRole('button', { name: en.chart.showTable }));
    const row = time.getByRole('row', { name: /28 Nov/ });
    expect(row).toHaveTextContent('₹7,200');
    expect(row).toHaveTextContent('54');
    expect(time.getAllByRole('row')).toHaveLength(8); // head and 7 days
    const hours = within(screen.getByRole('region', { name: d.charts.byHour }));
    click(hours.getByRole('button', { name: en.chart.showTable }));
    expect(hours.getAllByRole('row')).toHaveLength(25);
    expect(hours.getByRole('row', { name: /10:00 to 11:00/ })).toHaveTextContent('40');
    expect(hours.getByRole('row', { name: /03:00 to 04:00/ })).toHaveTextContent('0');
  });

  it('wide tables scroll inside their card, long names are cut with the full name as a tooltip, and the range chips scroll on a phone', async () => {
    respond = () => HttpResponse.json(summary({ byOfficer: [{ officerId: OFF.a, name: 'Rakesh Kumar Srivastava-Choudhary of the Western Counter', passes: 1, collectionPaise: 5000 }] }));
    renderAdmin('/admin/dashboard');
    await loaded();
    for (const [name, label] of [[d.tables.deposits, d.tables.depositsRows], [d.tables.officers, d.tables.officersRows]]) {
      const wrap = within(screen.getByRole('region', { name })).getByRole('region', { name: label });
      expect(wrap).toHaveClass('ds-table-wrap--scroll');
      expect(wrap).toHaveAttribute('tabindex', '0');
    }
    const long = screen.getByTitle('Rakesh Kumar Srivastava-Choudhary of the Western Counter');
    expect(long).toHaveClass('ds-truncate');
    expect(screen.getByRole('button', { name: d.range['7d'] }).parentElement).toHaveClass('ds-range__chips');
  });

  it('bucket buttons are off while the figures are loading, so a click cannot use the wrong range', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    expect(screen.getAllByRole('button', { name: /^28 Nov:/ })).toHaveLength(1);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    respond = async () => {
      await gate;
      return HttpResponse.json(summary());
    };
    click(button(d.range['30d']));
    await waitFor(() => expect(document.querySelector('.ds-chartcard--loading')).not.toBeNull());
    expect(screen.queryByRole('button', { name: /^28 Nov:/ })).toBeNull();
    release();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^28 Nov:/ })).toHaveLength(1));
  });
});

describe('dashboard: range and filters', () => {
  it('changing the preset updates the URL and fetches the new range', async () => {
    const { router } = renderAdmin('/admin/dashboard');
    await loaded();
    expect(button(d.range['7d'])).toHaveAttribute('aria-pressed', 'true');
    click(button(d.range['30d']));
    await waitFor(() => expect(dashCalls).toHaveLength(2));
    expect(router.state.location.search).toBe('?range=30d');
    expect(dashCalls[1]?.get('from')).toBe('2026-11-04');
    expect(dashCalls[1]?.get('to')).toBe(TODAY);
    expect(button(d.range['30d'])).toHaveAttribute('aria-pressed', 'true');
    expect(button(d.range['7d'])).toHaveAttribute('aria-pressed', 'false');
  });

  it('a custom range shows its validation message and fetches only when valid', async () => {
    const { router } = renderAdmin('/admin/dashboard');
    await loaded();
    click(button(d.range.custom));
    const from = screen.getByLabelText(d.range.from);
    const to = screen.getByLabelText(d.range.to);
    fireEvent.change(from, { target: { value: '2026-12-02' } });
    fireEvent.change(to, { target: { value: '2026-12-01' } });
    click(button(d.range.apply));
    expect(screen.getByRole('alert')).toHaveTextContent(d.range.fromAfterTo);
    expect(from).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(from, { target: { value: '2024-01-01' } });
    fireEvent.change(to, { target: { value: '2026-12-01' } });
    click(button(d.range.apply));
    expect(screen.getByRole('alert')).toHaveTextContent(d.range.tooLong); // 2 years
    expect(dashCalls).toHaveLength(1);
    fireEvent.change(from, { target: { value: '2026-11-01' } });
    click(button(d.range.apply));
    await waitFor(() => expect(dashCalls).toHaveLength(2));
    expect(router.state.location.search).toBe('?from=2026-11-01&to=2026-12-01');
    expect(button(d.range.custom)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a filter pick opens a sheet, shows a count on its button, and Clear resets the filters but not the range', async () => {
    const { router } = renderAdmin('/admin/dashboard?range=30d');
    await loaded();
    expect(screen.queryByRole('button', { name: d.filters.clear })).toBeNull();
    click(button(d.filters.type));
    const dialog = await screen.findByRole('dialog', { name: d.filters.type });
    click(within(dialog).getByRole('checkbox', { name: 'Car' }));
    click(within(dialog).getByRole('checkbox', { name: 'Tempo' }));
    click(within(dialog).getByRole('button', { name: d.filters.apply }));
    await waitFor(() => expect(dashCalls).toHaveLength(2));
    expect(dashCalls[1]?.getAll('vehicleTypeId')).toEqual([VT.car, VT.tempo]);
    expect(button(/^Vehicle type/)).toHaveAccessibleName('Vehicle type 2 chosen');
    expect(screen.queryByRole('dialog')).toBeNull();

    click(button(d.filters.shift));
    click(within(await screen.findByRole('dialog', { name: d.filters.shift })).getByRole('radio', { name: d.filters.evening }));
    click(screen.getByRole('button', { name: d.filters.apply }));
    expect(await screen.findByRole('button', { name: 'Shift: Evening' })).toBeInTheDocument();

    click(button(d.filters.clear));
    await waitFor(() => expect(router.state.location.search).toBe('?range=30d'));
    expect(button(d.filters.type)).toHaveAccessibleName('Vehicle type');
    expect(button(d.filters.shift)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: d.filters.clear })).toBeNull();
  });

  it('officers can be picked from the officer list', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    click(button(d.filters.officer));
    const dialog = await screen.findByRole('dialog', { name: d.filters.officer });
    await within(dialog).findByRole('checkbox', { name: 'Rakesh Kumar' });
    click(within(dialog).getByRole('checkbox', { name: 'Rakesh Kumar' }));
    click(within(dialog).getByRole('button', { name: d.filters.apply }));
    await waitFor(() => expect(dashCalls.at(-1)?.getAll('officerId')).toEqual([OFF.a]));
  });

  it('Cancel leaves the filter as it was', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    click(button(d.filters.type));
    const dialog = await screen.findByRole('dialog', { name: d.filters.type });
    click(within(dialog).getByRole('checkbox', { name: 'Car' }));
    click(within(dialog).getByRole('button', { name: d.filters.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dashCalls).toHaveLength(1);
  });

  it('says that deposits ignore the type and officer filters, but not for the shift filter', async () => {
    const view = renderAdmin(`/admin/dashboard?type=${VT.car}`);
    await loaded();
    expect(screen.getAllByText(d.tiles.depositsIgnore)).toHaveLength(3); // two tiles and the Cash vs deposits card
    expect(within(screen.getByRole('region', { name: d.tables.deposits })).getByText(d.tiles.depositsIgnore)).toBeInTheDocument();
    view.unmount();
    renderAdmin('/admin/dashboard?shift=morning');
    await loaded();
    expect(screen.queryByText(d.tiles.depositsIgnore)).toBeNull();
  });
});

describe('dashboard: drill-downs', () => {
  it('a day bucket opens that day in the Daily record', async () => {
    const { router } = renderAdmin('/admin/dashboard');
    await loaded();
    const bucket = screen.getByRole('button', { name: /^28 Nov: ₹7,200/ });
    click(bucket);
    await waitFor(() => expect(pathOf(router)).toBe('/admin/passes'));
    expect(router.state.location.search).toBe('?date=2026-11-28');
  });

  it('a week bucket narrows the range to that week, inside the range on screen', async () => {
    respond = (q) =>
      HttpResponse.json(
        q.get('from') === '2026-11-03'
          ? summary({ from: '2026-11-03', to: '2026-11-09', bucket: 'day' })
          : summary({
              from: '2026-10-28',
              to: '2026-11-17',
              bucket: 'week',
              series: [
                { start: '2026-10-26', collectionPaise: 1_000_000, passes: 80 },
                { start: '2026-11-02', collectionPaise: 2_000_000, passes: 150 },
              ],
            }),
      );
    const { router } = renderAdmin('/admin/dashboard?from=2026-10-28&to=2026-11-17');
    await loaded();
    expect(screen.queryByRole('button', { name: /^26 Oct/ })).toBeNull(); // no label from before the range
    expect(screen.getByRole('button', { name: /^2 Nov: ₹20,000/ })).toBeInTheDocument();
    click(screen.getByRole('button', { name: /^28 Oct: ₹10,000/ })); // the first bucket starts before the range; its label is the range's first day
    await waitFor(() => expect(router.state.location.search).toBe('?from=2026-10-28&to=2026-11-01'));
  });

  it('the custom from and to follow the address: after a week drill-down and after Back', async () => {
    respond = (q) =>
      HttpResponse.json(
        q.get('to') === '2026-11-01'
          ? summary({ from: '2026-10-28', to: '2026-11-01', bucket: 'day' })
          : summary({ from: '2026-10-28', to: '2026-11-17', bucket: 'week', series: [{ start: '2026-10-26', collectionPaise: 1_000_000, passes: 80 }, { start: '2026-11-02', collectionPaise: 2_000_000, passes: 150 }] }),
      );
    const { router } = renderAdmin('/admin/dashboard?from=2026-10-28&to=2026-11-17');
    await loaded();
    expect(screen.getByLabelText(d.range.to)).toHaveValue('2026-11-17');
    click(screen.getByRole('button', { name: /^28 Oct: ₹10,000/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?from=2026-10-28&to=2026-11-01'));
    expect(screen.getByLabelText(d.range.from)).toHaveValue('2026-10-28');
    expect(screen.getByLabelText(d.range.to)).toHaveValue('2026-11-01');
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(router.state.location.search).toBe('?from=2026-10-28&to=2026-11-17'));
    expect(screen.getByLabelText(d.range.to)).toHaveValue('2026-11-17');
  });

  it('a half-typed custom range survives a re-render, and a preset in the address closes the form', async () => {
    const { router } = renderAdmin('/admin/dashboard?from=2026-11-01&to=2026-11-10');
    await loaded();
    fireEvent.change(screen.getByLabelText(d.range.from), { target: { value: '2026-11-03' } });
    await act(async () => {
      await router.navigate('/admin/dashboard?from=2026-11-01&to=2026-11-10', { replace: true }); // same period: nothing to follow
    });
    expect(screen.getByLabelText(d.range.from)).toHaveValue('2026-11-03');
    await act(async () => {
      await router.navigate('/admin/dashboard?range=30d');
    });
    await waitFor(() => expect(button(d.range['30d'])).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByLabelText(d.range.from)).toBeNull();
  });

  it('a month bucket narrows the range to that month', async () => {
    respond = () => HttpResponse.json(summary({ from: '2026-09-15', to: TODAY, bucket: 'month', series: [{ start: '2026-10-01', collectionPaise: 1_000_000, passes: 80 }, { start: '2026-11-01', collectionPaise: 2_000_000, passes: 150 }] }));
    const { router } = renderAdmin('/admin/dashboard?from=2026-09-15&to=2026-12-03');
    await loaded();
    click(screen.getByRole('button', { name: /^Nov 2026: ₹20,000/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?from=2026-11-01&to=2026-11-30'));
  });

  it('a deposits row opens that day, an issue row opens that pass', async () => {
    const { router } = renderAdmin('/admin/dashboard');
    await loaded();
    const deposits = within(screen.getByRole('region', { name: d.tables.deposits }));
    click(deposits.getAllByRole('link', { name: '2 Dec' })[0]!);
    await waitFor(() => expect(pathOf(router)).toBe('/admin/passes'));
    expect(router.state.location.search).toBe('?date=2026-12-02');
    await act(() => router.navigate('/admin/dashboard'));
    await loaded();
    const issues = within(screen.getByRole('region', { name: d.tables.issues }));
    expect(issues.getByRole('link', { name: 'JH02BB2222' })).toHaveAttribute('href', `/admin/pass/${PASS.p2}?date=2026-12-03`);
    click(issues.getByRole('link', { name: 'JH02BB2222' }));
    await waitFor(() => expect(pathOf(router)).toBe(`/admin/pass/${PASS.p2}`));
    expect(router.state.location.search).toBe('?date=2026-12-03');
  });
});

describe('dashboard: download', () => {
  it('the button fetches the CSV for the filter and saves it', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:csv');
    URL.revokeObjectURL = vi.fn();
    const click_ = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderAdmin(`/admin/dashboard?shift=evening`);
    await loaded();
    click(button(d.filters.download));
    expect(await screen.findByText('Saved passes_2026-11-27_2026-12-03.csv.')).toBeInTheDocument();
    expect(csvCalls).toHaveLength(1);
    expect(csvCalls[0]?.get('from')).toBe('2026-11-27');
    expect(csvCalls[0]?.get('to')).toBe(TODAY);
    expect(csvCalls[0]?.get('shift')).toBe('evening');
    expect(click_).toHaveBeenCalledTimes(1);
    expect((click_.mock.contexts[0] as HTMLAnchorElement).download).toBe('passes_2026-11-27_2026-12-03.csv');
    expect(button(d.filters.download)).toBeEnabled();
  });

  it('says so when the file could not be fetched', async () => {
    msw.use(http.get(`${BASE}/api/admin/passes/export`, () => HttpResponse.json({ status: 500, code: 'SERVER' }, { status: 500 })));
    renderAdmin('/admin/dashboard');
    await loaded();
    click(button(d.filters.download));
    expect(await screen.findByText(d.filters.downloadFailed)).toBeInTheDocument();
  });

  it('offline: the notice shows and Download is disabled', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    expect(button(d.filters.download)).toBeEnabled();
    act(() => setOnline(false));
    expect(await screen.findByText(en.admin.needsInternet)).toBeInTheDocument();
    expect(button(d.filters.download)).toBeDisabled();
  });
});

describe('dashboard: states', () => {
  it('the first load shows skeletons in the cards, then the figures', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    respond = async () => {
      await gate;
      return HttpResponse.json(summary());
    };
    renderAdmin('/admin/dashboard');
    const status = await screen.findByRole('status', { name: d.loadingLabel });
    expect(status.querySelectorAll('.ds-skeleton').length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByText('₹48,250')).toBeNull();
    release();
    await loaded();
    expect(screen.queryByRole('status', { name: d.loadingLabel })).toBeNull();
  });

  it('a changed filter keeps the old figures, dimmed, until the new ones arrive', async () => {
    renderAdmin('/admin/dashboard');
    await loaded();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    respond = async () => {
      await gate;
      return HttpResponse.json(summary({ kpis: { ...summary().kpis, collectionPaise: 9_900_000 } }));
    };
    click(button(d.range['30d']));
    await waitFor(() => expect(document.querySelector('.ds-chartcard--loading')).not.toBeNull());
    expect(screen.getByText('₹48,250')).toBeInTheDocument(); // still the old figures
    expect(document.querySelector('.ds-stats--loading')).not.toBeNull();
    expect(document.querySelector('.ds-skeleton')).toBeNull();
    release();
    expect(await screen.findByText('₹99,000')).toBeInTheDocument();
    expect(document.querySelector('.ds-chartcard--loading')).toBeNull();
  });

  it('an empty range says so, with the filter named when one is on', async () => {
    respond = () => HttpResponse.json(emptySummary());
    const view = renderAdmin('/admin/dashboard');
    expect(await screen.findByText(d.empty)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: d.charts.time })).toBeNull();
    view.unmount();
    renderAdmin(`/admin/dashboard?type=${VT.car}`);
    expect(await screen.findByText(d.emptyFiltered)).toBeInTheDocument();
  });

  it('a failed load shows a retry, and a retry loads it', async () => {
    let fail = true;
    respond = () => (fail ? HttpResponse.json({ status: 500, code: 'SERVER' }, { status: 500 }) : HttpResponse.json(summary()));
    renderAdmin('/admin/dashboard');
    expect(await screen.findByText(en.admin.loadFailed)).toBeInTheDocument();
    fail = false;
    click(button(en.admin.retry));
    await loaded();
  });

  it('on a dead connection the neutral offline notice shows, with Retry, and loads again when the connection is back', async () => {
    let up = false;
    respond = () => (up ? HttpResponse.json(summary()) : HttpResponse.error());
    renderAdmin('/admin/dashboard');
    expect(await screen.findByText(en.admin.needsInternet)).toBeInTheDocument();
    expect(button(d.filters.download)).toBeDisabled();
    up = true;
    click(button(en.admin.retry));
    await loaded();
    expect(button(d.filters.download)).toBeEnabled();
  });

  it('a sleeping server shows the starting notice', async () => {
    respond = async () => {
      await delay('infinite');
      return HttpResponse.json(summary());
    };
    renderAdmin('/admin/dashboard', { timeoutMs: 20 });
    expect(await screen.findByText(en.admin.serverStarting, undefined, { timeout: 3000 })).toBeInTheDocument();
  });
});
