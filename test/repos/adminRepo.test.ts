import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApiClient } from '@/api/apiClient';
import { createAdminRepo } from '@/repos/adminRepo';
import { BASE } from '../helpers/fakeAdminServer';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterEach(() => msw.resetHandlers());
afterAll(() => msw.close());

const api = createApiClient(
  { getAccessToken: async () => 'tok', getRefreshToken: async () => 'r', onTokens: async () => {}, onExpired: () => {} },
  { baseUrl: BASE },
);
const repo = createAdminRepo(api);

/** Records the request and answers with `answer`. */
function serve(method: 'get' | 'put' | 'post', path: string, answer: () => Response) {
  const seen: { url: URL; body: unknown; auth: string | null }[] = [];
  msw.use(
    http[method](`${BASE}${path}`, async ({ request }) => {
      const text = await request.text();
      seen.push({ url: new URL(request.url), body: text ? JSON.parse(text) : undefined, auth: request.headers.get('Authorization') });
      return answer();
    }),
  );
  return seen;
}

describe('adminRepo', () => {
  it('reads a day with the date in the query and the bearer token', async () => {
    const day = { date: '2026-12-03', entries: [], totals: { entryCount: 0, tickets: 0, amountPaise: 0 } };
    const seen = serve('get', '/api/admin/entries', () => HttpResponse.json(day));
    expect(await repo.dayRecord('2026-12-03')).toEqual({ ok: true, value: day });
    expect(seen[0]?.url.search).toBe('?date=2026-12-03');
    expect(seen[0]?.auth).toBe('Bearer tok');
  });

  it('sends only the changed fields plus the reason, and a void with its reason', async () => {
    const put = serve('put', '/api/admin/entries/e1', () => HttpResponse.json({ id: 'e1' }));
    const post = serve('post', '/api/admin/entries/e1/void', () => HttpResponse.json({ id: 'e1' }));
    await repo.editEntry('e1', { tickets: 40, amountPaise: 1200050 }, 'Counted again');
    await repo.voidEntry('e1', 'Entered twice');
    expect(put[0]?.body).toEqual({ tickets: 40, amountPaise: 1200050, reason: 'Counted again' });
    expect(post[0]?.body).toEqual({ reason: 'Entered twice' });
  });

  it('asks for one entry\'s audit rows and for rejected items in a date range or all', async () => {
    const audit = serve('get', '/api/admin/audit', () => HttpResponse.json([]));
    const rejected = serve('get', '/api/admin/rejected-items', () => HttpResponse.json([]));
    await repo.entryHistory('e 1');
    await repo.rejectedItems({ from: '2026-12-01', to: '2026-12-03' });
    await repo.rejectedItems();
    expect(audit[0]?.url.search).toBe('?entity=Entry&entityId=e%201');
    expect(rejected[0]?.url.search).toBe('?from=2026-12-01&to=2026-12-03');
    expect(rejected[1]?.url.search).toBe('');
  });

  it('puts bus, officer and password changes', async () => {
    const bus = serve('put', '/api/admin/buses/b1', () => HttpResponse.json({ id: 'b1' }));
    const officer = serve('put', '/api/admin/officers/o1', () => HttpResponse.json({ id: 'o1' }));
    const password = serve('put', '/api/admin/officer-password', () => new HttpResponse(null, { status: 204 }));
    await repo.updateBus('b1', { isActive: false });
    await repo.updateOfficer('o1', { name: 'Sunita' });
    expect(await repo.changeCounterPassword('longenough1')).toEqual({ ok: true, value: undefined });
    expect(bus[0]?.body).toEqual({ isActive: false });
    expect(officer[0]?.body).toEqual({ name: 'Sunita' });
    expect(password[0]?.body).toEqual({ newPassword: 'longenough1' });
  });

  it('puts the admin password change and tells a wrong password and the limit apart', async () => {
    const put = serve('put', '/api/admin/admin-password', () => new HttpResponse(null, { status: 204 }));
    expect(await repo.changeAdminPassword('old-one-1', 'new-one-1')).toEqual({ ok: true, value: undefined });
    expect(put[0]?.body).toEqual({ currentPassword: 'old-one-1', newPassword: 'new-one-1' });
    serve('put', '/api/admin/admin-password', () => HttpResponse.json({ code: 'WRONG_PASSWORD' }, { status: 400 }));
    expect(await repo.changeAdminPassword('x', 'new-one-1')).toEqual({ ok: false, failure: 'wrongPassword' });
    serve('put', '/api/admin/admin-password', () => HttpResponse.json({ code: 'RATE_LIMITED' }, { status: 429 }));
    expect(await repo.changeAdminPassword('x', 'new-one-1')).toEqual({ ok: false, failure: 'rateLimited' });
  });

  it.each([
    [404, 'notFound'],
    [409, 'conflict'],
    [400, 'validation'],
    [500, 'other'],
    [403, 'other'],
  ] as const)('maps HTTP %i to %s', async (status, failure) => {
    serve('get', '/api/admin/buses', () => HttpResponse.json({ code: 'X' }, { status }));
    expect(await repo.buses()).toEqual({ ok: false, failure });
  });

  it('maps a dead connection to offline', async () => {
    msw.use(http.get(`${BASE}/api/admin/officers`, () => HttpResponse.error()));
    expect(await repo.officers()).toEqual({ ok: false, failure: 'offline' });
  });
});
