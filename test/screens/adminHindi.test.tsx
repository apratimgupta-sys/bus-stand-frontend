import { fireEvent, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardResponse } from '@/admin/dashboard/dashboardApi';
import en from '@/i18n/en.json';
import hi from '@/i18n/hi.json';
import { type Language, setLanguage } from '@/i18n/language';
import { newAdminServer, PASS, renderAdmin, setViewport, TODAY, useAdminClock } from '../helpers/adminEnv';
import { BASE, type FakeAdminServer } from '../helpers/fakeAdminServer';
import { VT } from '../helpers/feeFixtures';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

const zero = { collectionPaise: 0, passes: 0, depositedPaise: 0, expectedPaise: 0, differencePaise: 0, shiftsNotDeposited: 0, voids: 0, feeDiffers: 0, ticketsPaise: 0 };
const CSV = '\uFEFFDate,Time (IST),Vehicle type\r\n2026-12-03,10:05,Car\r\n';

/** 30 Nov - 3 Dec: ₹1,850 from 32 passes, ₹1,500 short; an excess and a settled shift, and one not deposited. */
const summary: DashboardResponse = {
  from: '2026-11-30',
  to: TODAY,
  bucket: 'day',
  previous: { from: '2026-11-26', to: '2026-11-29' },
  ticketsIncluded: false,
  kpis: { ...zero, collectionPaise: 185_000, passes: 32, depositedPaise: 35_000, expectedPaise: 185_000, differencePaise: -150_000, shiftsNotDeposited: 1, voids: 1 },
  previousKpis: { ...zero, collectionPaise: 100_000, passes: 32, differencePaise: 20_000 },
  series: [
    { start: '2026-11-30', collectionPaise: 40_000, passes: 8 },
    { start: '2026-12-01', collectionPaise: 90_000, passes: 12 },
    { start: '2026-12-02', collectionPaise: 0, passes: 0 },
    { start: '2026-12-03', collectionPaise: 55_000, passes: 12 },
  ],
  byType: [
    { vehicleTypeId: VT.car, name: 'Car', passes: 30, collectionPaise: 150_000 },
    { vehicleTypeId: VT.tempo, name: 'Tempo', passes: 2, collectionPaise: 35_000 },
  ],
  byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, passes: hour === 10 ? 32 : 0, collectionPaise: hour === 10 ? 185_000 : 0 })),
  byOfficer: [{ officerId: '0193a000-0000-7000-8000-0000000000c1', name: 'Rakesh Kumar', passes: 32, collectionPaise: 185_000 }],
  deposits: [
    { date: '2026-12-03', shift: 'morning', expectedPaise: 185_000, depositedPaise: 35_000, differencePaise: -150_000 },
    { date: '2026-12-02', shift: 'evening', expectedPaise: 10_000, depositedPaise: 12_000, differencePaise: 2_000 },
    { date: '2026-12-02', shift: 'morning', expectedPaise: 10_000, depositedPaise: 10_000, differencePaise: 0 },
    { date: '2026-12-01', shift: 'evening', expectedPaise: 10_000, depositedPaise: null, differencePaise: null },
  ],
  issues: [],
};

let server: FakeAdminServer;
let csvCalls: string[];
let saved: Blob[];

beforeEach(async () => {
  useAdminClock();
  setViewport(390);
  server = newAdminServer();
  csvCalls = [];
  saved = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => (saved.push(b as Blob), 'blob:x'));
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  msw.use(
    http.get(`${BASE}/api/admin/dashboard`, () => HttpResponse.json(summary)),
    http.get(`${BASE}/api/admin/passes/export`, ({ request }) => {
      csvCalls.push(new URL(request.url).search);
      return new HttpResponse(CSV, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="passes_2026-11-27_${TODAY}.csv"` } });
    }),
    ...server.handlers,
  );
  await setLanguage('hi');
});
afterEach(() => {
  msw.resetHandlers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tile = (label: string) => within(screen.getByText(label, { selector: '.ds-stat__label' }).closest('.ds-stat') as HTMLElement);

describe('dashboard in Hindi', () => {
  it('the tiles say वसूली, and a shortfall reads कम ₹1,500', async () => {
    renderAdmin('/admin/dashboard');
    await screen.findByText('₹1,850', { selector: '.ds-stat__value' });
    expect(tile('वसूली').getByText('₹1,850')).toBeInTheDocument();
    expect(tile('वसूली').getByText('26 नवंबर – 29 नवंबर से तुलना')).toBeInTheDocument();
    expect(tile('जमा कम / ज़्यादा').getByText('कम ₹1,500')).toBeInTheDocument();
    expect(tile('जमा कम / ज़्यादा').getByText('पिछली बार: ज़्यादा ₹200')).toBeInTheDocument();
  });

  it('each shift says कम, ज़्यादा, बराबर or जमा नहीं हुई, under a Hindi date', async () => {
    renderAdmin('/admin/dashboard');
    const row = async (id: string) => within(await screen.findByTestId(`deposit-${id}`));
    expect((await row('2026-12-03-morning')).getByText('कम ₹1,500')).toBeInTheDocument();
    expect((await row('2026-12-03-morning')).getByText('3 दिसंबर')).toBeInTheDocument();
    expect((await row('2026-12-02-evening')).getByText('ज़्यादा ₹20')).toBeInTheDocument();
    expect((await row('2026-12-02-morning')).getByText('बराबर')).toBeInTheDocument();
    expect((await row('2026-12-01-evening')).getByText('जमा नहीं हुई')).toBeInTheDocument();
  });

  it('the charts are described in Hindi sentences', async () => {
    renderAdmin('/admin/dashboard');
    expect(
      await screen.findByRole('group', {
        name: 'वसूली, 30 नवंबर से 3 दिसंबर तक। सबसे ज़्यादा ₹900 (1 दिसंबर), सबसे कम ₹0 (2 दिसंबर)। पास, 30 नवंबर से 3 दिसंबर तक। सबसे ज़्यादा 12 (1 दिसंबर), सबसे कम 0 (2 दिसंबर)।',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'वसूली: कार ₹1,500, टेम्पो ₹350' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'पास, घंटे के अनुसार। सबसे ज़्यादा 32, 10:00 से 11:00 के बीच।' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1 दिसंबर: ₹900 वसूली, 12 पास' })).toBeInTheDocument();
  });

  it('downloads the same CSV with the same request in both languages', async () => {
    for (const [language, words] of [['en', en], ['hi', hi]] as const) {
      await setLanguage(language satisfies Language);
      const view = renderAdmin(`/admin/dashboard?range=7d&type=${VT.car}&shift=morning`);
      fireEvent.click(await screen.findByRole('button', { name: words.admin.dashboard.filters.download }));
      await screen.findByText(words.admin.dashboard.filters.downloaded.replace('{{name}}', `passes_2026-11-27_${TODAY}.csv`));
      view.unmount();
    }
    expect(csvCalls).toHaveLength(2);
    expect(csvCalls[1]).toBe(csvCalls[0]);
    const [english, hindi] = await Promise.all(saved.map((b) => b.arrayBuffer()));
    expect(new Uint8Array(hindi!)).toEqual(new Uint8Array(english!));
  });
});

it('a void that fails says the void failed, not that something was not saved', async () => {
  server.state.failNext.set(`POST /api/admin/passes/${PASS.p2}/void`, { status: 500, code: 'X' });
  renderAdmin(`/admin/pass/${PASS.p2}?date=${TODAY}`);
  fireEvent.change(await screen.findByLabelText('कारण'), { target: { value: 'दो बार दर्ज हो गया' } });
  fireEvent.click(screen.getByRole('button', { name: 'पास रद्द करें' }));
  expect(await screen.findByText('रद्द नहीं हुआ। फिर कोशिश करें।')).toBeInTheDocument();
});

it('the Edit bus dialog asks for बस का नंबर, as its error does', async () => {
  renderAdmin('/admin/manage/buses');
  fireEvent.click(await screen.findByLabelText('JH01AB1234 ठीक करें'));
  const field = within(screen.getByRole('dialog')).getByLabelText('बस का नंबर');
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: hi.admin.manage.saveChanges }));
  expect(await screen.findByRole('alert')).toHaveTextContent('बस का नंबर लिखें');
});
