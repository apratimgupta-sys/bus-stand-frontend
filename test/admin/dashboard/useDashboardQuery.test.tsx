import { act, renderHook, waitFor } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { useEffect, type ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDashboardApi, exportUrl, saveBlob, type DashboardResponse } from '@/admin/dashboard/dashboardApi';
import { filterFromParams, paramsFromFilter, useDashboardQuery } from '@/admin/dashboard/useDashboardQuery';
import { createApiClient } from '@/api/apiClient';
import { ServicesContext, type Services } from '@/app/services';

const BASE = 'http://api.test';
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const TODAY = '2026-12-11';
const T1 = '0197c000-0000-7000-8000-000000000001';
const T2 = '0197c000-0000-7000-8000-000000000002';
const O1 = '0197c000-0000-7000-8000-0000000000a1';

const zero = { collectionPaise: 0, passes: 0, depositedPaise: 0, expectedPaise: 0, differencePaise: 0, shiftsNotDeposited: 0, voids: 0, feeDiffers: 0, ticketsPaise: 0 };
const summary = (over: Partial<DashboardResponse> = {}, passes = 5): DashboardResponse => ({
  from: '2026-12-05',
  to: TODAY,
  bucket: 'day',
  previous: { from: '2026-11-28', to: '2026-12-04' },
  ticketsIncluded: false,
  kpis: { ...zero, passes, collectionPaise: passes * 5000 },
  previousKpis: zero,
  series: [],
  byType: [],
  byHour: [],
  byOfficer: [],
  deposits: [],
  issues: [],
  ...over,
});

const api = createApiClient(
  { getAccessToken: async () => 'secret-token', getRefreshToken: async () => 'r', onTokens: async () => {}, onExpired: () => {} },
  { baseUrl: BASE, timeoutMs: 400 },
);
const services = { auth: { api } } as unknown as Services;

const here = { path: '' };
function Spy() {
  const l = useLocation();
  useEffect(() => {
    here.path = `${l.pathname}${l.search}`;
  });
  return null;
}
const wrapper = (initial: string) =>
  function W({ children }: { children: ReactNode }) {
    return (
      <ServicesContext.Provider value={services}>
        <MemoryRouter initialEntries={[initial]}>
          <Spy />
          {children}
        </MemoryRouter>
      </ServicesContext.Provider>
    );
  };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T06:00:00Z') }); // 11:30 IST
});
afterEach(() => vi.useRealTimers());

describe('URL round-trip', () => {
  it('defaults to range=7d', () => {
    const f = filterFromParams(new URLSearchParams(), TODAY);
    expect(f).toEqual({ range: '7d', from: '2026-12-05', to: TODAY, types: [], shift: null, officers: [] });
  });

  it('reads and writes repeated type and officer, shift, and a custom range', () => {
    const qs = 'from=2026-11-01&to=2026-11-30&type=a&type=b&shift=evening&officer=x&officer=y';
    const f = filterFromParams(new URLSearchParams(qs), TODAY);
    expect(f).toEqual({ range: 'custom', from: '2026-11-01', to: '2026-11-30', types: ['a', 'b'], shift: 'evening', officers: ['x', 'y'] });
    expect(paramsFromFilter(f).toString()).toBe(qs);
  });

  it('a preset in the URL wins; junk falls back to 7d', () => {
    expect(filterFromParams(new URLSearchParams('range=lastMonth'), TODAY)).toMatchObject({ range: 'lastMonth', from: '2026-11-01', to: '2026-11-30' });
    expect(filterFromParams(new URLSearchParams('range=bogus&shift=night'), TODAY)).toMatchObject({ range: '7d', shift: null });
    expect(filterFromParams(new URLSearchParams('from=2026-12-20&to=2026-12-25'), TODAY).range).toBe('7d'); // future
  });
});

describe('useDashboardQuery', () => {
  it('loads with the default filter and sends the API parameter names', async () => {
    const seen: URL[] = [];
    server.use(
      http.get(`${BASE}/api/admin/dashboard`, ({ request }) => {
        seen.push(new URL(request.url));
        return HttpResponse.json(summary());
      }),
    );
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    expect(result.current.state).toBe('loading');
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(seen[0]!.searchParams.get('from')).toBe('2026-12-05');
    expect(seen[0]!.searchParams.get('to')).toBe(TODAY);
  });

  it('setFilter writes the URL; repeated params go to the API as vehicleTypeId/officerId', async () => {
    const seen: URL[] = [];
    server.use(
      http.get(`${BASE}/api/admin/dashboard`, ({ request }) => {
        seen.push(new URL(request.url));
        return HttpResponse.json(summary());
      }),
    );
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard?range=30d') });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    act(() => result.current.setFilter({ types: [T1, T2], shift: 'morning', officers: [O1] }));
    await waitFor(() => expect(seen).toHaveLength(2));
    expect(here.path).toBe(`/admin/dashboard?range=30d&type=${T1}&type=${T2}&shift=morning&officer=${O1}`);
    expect(seen[1]!.searchParams.getAll('vehicleTypeId')).toEqual([T1, T2]);
    expect(seen[1]!.searchParams.getAll('officerId')).toEqual([O1]);
    expect(seen[1]!.searchParams.get('shift')).toBe('morning');
    expect(result.current.filter.types).toEqual([T1, T2]);

    act(() => result.current.setFilter({ range: 'custom', from: '2026-11-01', to: '2026-11-10' }));
    expect(here.path).toContain('from=2026-11-01&to=2026-11-10');
    expect(here.path).not.toContain('range=');
    act(() => result.current.setFilter({ range: 'today' }));
    expect(here.path).toContain('range=today');
    expect(here.path).not.toContain('from=');
  });

  it('ignores a stale response after the filter changes', async () => {
    server.use(
      http.get(`${BASE}/api/admin/dashboard`, async ({ request }) => {
        const shift = new URL(request.url).searchParams.get('shift');
        if (shift === 'morning') {
          await delay(150);
          return HttpResponse.json(summary({}, 1)); // slow, old filter
        }
        return HttpResponse.json(summary({}, 9));
      }),
    );
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard?shift=morning') });
    act(() => result.current.setFilter({ shift: 'evening' }));
    await waitFor(() => expect(result.current.data?.kpis.passes).toBe(9));
    await new Promise((r) => setTimeout(r, 300)); // the old answer arrives
    expect(result.current.data?.kpis.passes).toBe(9);
    expect(result.current.filter.shift).toBe('evening');
  });

  it('is empty when the range has no passes and no deposits', async () => {
    server.use(http.get(`${BASE}/api/admin/dashboard`, () => HttpResponse.json(summary({}, 0))));
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    await waitFor(() => expect(result.current.state).toBe('empty'));
  });

  it('is ready with zero passes but a deposit', async () => {
    const deposits = [{ date: TODAY, shift: 'morning' as const, expectedPaise: 0, depositedPaise: 100, differencePaise: 100 }];
    server.use(http.get(`${BASE}/api/admin/dashboard`, () => HttpResponse.json(summary({ deposits, kpis: { ...zero, depositedPaise: 100 } }, 0))));
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    await waitFor(() => expect(result.current.state).toBe('ready'));
  });

  it('a range with only voided passes is not empty', async () => {
    const issues = [{ passId: 'p', date: TODAY, time: '10:00', regNo: 'JH01', type: 'Car', kind: 'void' as const, feePaise: 5000, officer: 'A' }];
    server.use(http.get(`${BASE}/api/admin/dashboard`, () => HttpResponse.json(summary({ issues, kpis: { ...zero, voids: 1 } }, 0))));
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    await waitFor(() => expect(result.current.state).toBe('ready'));
  });

  it('expected cash or tickets alone are not empty either', async () => {
    server.use(http.get(`${BASE}/api/admin/dashboard`, () => HttpResponse.json(summary({ kpis: { ...zero, expectedPaise: 100, ticketsPaise: 100 } }, 0))));
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    await waitFor(() => expect(result.current.state).toBe('ready'));
  });

  it('a sleeping server is retried by itself, then answers', async () => {
    let calls = 0;
    server.use(
      http.get(`${BASE}/api/admin/dashboard`, async () => {
        if (++calls <= 2) await delay(800); // past the 400 ms client timeout
        return HttpResponse.json(summary());
      }),
    );
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    await waitFor(() => expect(result.current.state).toBe('ready'), { timeout: 6000 });
    expect(calls).toBe(3);
  }, 10_000);

  it('gives up after three tries as error/starting', async () => {
    let calls = 0;
    server.use(
      http.get(`${BASE}/api/admin/dashboard`, async () => {
        calls++;
        await delay(800);
        return HttpResponse.json(summary());
      }),
    );
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    await waitFor(() => expect(result.current.state).toBe('error'), { timeout: 8000 });
    expect(result.current.failure).toBe('starting');
    expect(calls).toBe(3);
  }, 12_000);

  it('a new filter gets all its tries, whatever the old one used up', async () => {
    const calls = { morning: 0, evening: 0 };
    server.use(
      http.get(`${BASE}/api/admin/dashboard`, async ({ request }) => {
        const shift = new URL(request.url).searchParams.get('shift') as 'morning' | 'evening';
        if (++calls[shift] <= 2) await delay(800);
        return HttpResponse.json(summary({}, shift === 'morning' ? 1 : 9));
      }),
    );
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard?shift=morning') });
    await waitFor(() => expect(calls.morning).toBe(2), { timeout: 4000 }); // two tries used up
    act(() => result.current.setFilter({ shift: 'evening' }));
    await waitFor(() => expect(result.current.data?.kpis.passes).toBe(9), { timeout: 6000 });
    expect(calls.evening).toBe(3);
  }, 12_000);

  it('error, offline, and retry', async () => {
    let mode: 'error' | 'offline' | 'ok' = 'error';
    server.use(
      http.get(`${BASE}/api/admin/dashboard`, () => {
        if (mode === 'offline') return HttpResponse.error();
        if (mode === 'error') return HttpResponse.json({ code: 'X' }, { status: 500 });
        return HttpResponse.json(summary());
      }),
    );
    const { result } = renderHook(() => useDashboardQuery(), { wrapper: wrapper('/admin/dashboard') });
    await waitFor(() => expect(result.current.state).toBe('error'));
    mode = 'offline';
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.state).toBe('offline'));
    mode = 'ok';
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.state).toBe('ready'));
  });
});

describe('exportCsv', () => {
  const filter = filterFromParams(new URLSearchParams(`range=7d&type=${T1}&shift=evening&officer=${O1}`), TODAY);

  it('the path has the filter and never the token', () => {
    const url = exportUrl(filter);
    expect(url).toBe(`/api/admin/passes/export?from=2026-12-05&to=${TODAY}&vehicleTypeId=${T1}&shift=evening&officerId=${O1}`);
    expect(url).not.toMatch(/token|secret/i);
  });

  it('fetches with the bearer header, saves under the Content-Disposition filename, and revokes the URL', async () => {
    let auth: string | null = null;
    let requested = '';
    server.use(
      http.get(`${BASE}/api/admin/passes/export`, ({ request }) => {
        auth = request.headers.get('authorization');
        requested = request.url;
        return new HttpResponse('Date,Reg\n', { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="passes_2026-12-05_2026-12-11.csv"' } });
      }),
    );
    const create = vi.fn(() => 'blob:fake');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: { download: string; href: string }[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href });
    });
    const res = await createDashboardApi(api).exportCsv(filter);
    click.mockRestore();
    expect(res).toEqual({ ok: true, value: { filename: 'passes_2026-12-05_2026-12-11.csv' } });
    expect(auth).toBe('Bearer secret-token');
    expect(requested).not.toContain('secret-token');
    expect(clicked).toEqual([{ download: 'passes_2026-12-05_2026-12-11.csv', href: 'blob:fake' }]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(revoke).not.toHaveBeenCalled(); // not before the browser has started the download
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('revokes the object URL after a delay, not right after the click', () => {
    vi.useFakeTimers();
    try {
      const revoke = vi.fn();
      Object.assign(URL, { createObjectURL: () => 'blob:late', revokeObjectURL: revoke });
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      saveBlob(new Blob(['x']), 'x.csv');
      click.mockRestore();
      expect(revoke).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(revoke).toHaveBeenCalledWith('blob:late');
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to a name from the range, and maps a 400 to validation', async () => {
    server.use(http.get(`${BASE}/api/admin/passes/export`, () => new HttpResponse('x', { headers: { 'Content-Type': 'text/csv' } })));
    Object.assign(URL, { createObjectURL: () => 'blob:f', revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    expect(await createDashboardApi(api).exportCsv(filter)).toEqual({ ok: true, value: { filename: `passes_2026-12-05_${TODAY}.csv` } });
    server.use(http.get(`${BASE}/api/admin/passes/export`, () => HttpResponse.json({ code: 'VALIDATION' }, { status: 400 })));
    expect(await createDashboardApi(api).exportCsv(filter)).toEqual({ ok: false, failure: 'validation' });
    click.mockRestore();
  });

  it('refreshes once on 401 through the same client', async () => {
    let tokens = 0;
    const seen: (string | null)[] = [];
    const a = createApiClient(
      { getAccessToken: async () => (tokens ? 'new' : 'old'), getRefreshToken: async () => 'r', onTokens: async () => {}, onExpired: () => {} },
      { baseUrl: BASE },
    );
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => {
        tokens++;
        return HttpResponse.json({ accessToken: 'new', refreshToken: 'r2', role: 'Admin', expiresAt: '2030-01-01T00:00:00Z' });
      }),
      http.get(`${BASE}/api/admin/passes/export`, ({ request }) => {
        seen.push(request.headers.get('authorization'));
        return request.headers.get('authorization') === 'Bearer new'
          ? new HttpResponse('ok', { headers: { 'Content-Disposition': 'attachment; filename=a.csv' } })
          : new HttpResponse(null, { status: 401 });
      }),
    );
    expect((await a.getFile('/api/admin/passes/export?from=x')).filename).toBe('a.csv');
    expect(seen).toEqual(['Bearer old', 'Bearer new']);
  });
});
