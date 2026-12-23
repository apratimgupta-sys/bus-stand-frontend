// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ApiError, NetworkError } from '@/api/apiClient';
import { createAuthRepo, type AuthOptions } from '@/api/authRepo';
import { REFRESH_LOCK_NAME } from '@/api/refreshLock';
import { useSessionStore } from '@/state/session';
import { openDb } from '@/db/client';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import { newId } from '@/core/ids';
import { queueLockManager, setNavigatorLocks } from '../helpers/fakeSyncServer';
import { openTestDb } from '../helpers/testDb';

const BASE = 'http://api.test';
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

let db: ReturnType<typeof openTestDb>;
beforeEach(() => {
  db = openTestDb();
  vi.stubEnv('VITE_API_BASE_URL', BASE);
  useSessionStore.setState({ state: 'signedOut', ready: false });
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});

const pair = (n: number, role: 'Officer' | 'Admin' = 'Officer') => ({
  accessToken: `access-${n}`,
  refreshToken: `refresh-${n}`,
  role,
  expiresAt: '2026-12-03T10:30:00Z',
});

const kvDump = async () => Object.fromEntries((await db.kv.toArray()).map((r) => [r.key, r.value]));
const kvKeys = async () => (await db.kv.toArray()).map((r) => r.key).sort();
/** What stays after a signed-in session ends: the install's id and the id of the session (no tokens). */
const ENDED = ['busmis.sessionId', 'deviceId'];

function loginHandler(role: 'Officer' | 'Admin' = 'Officer') {
  return http.post(`${BASE}/api/auth/login`, async ({ request }) => {
    const body = (await request.json()) as { password: string };
    if (body.password !== 'right') {
      return HttpResponse.json({ code: 'UNAUTHORIZED', detail: 'Bad credentials' }, { status: 401 });
    }
    return HttpResponse.json(pair(1, role));
  });
}

async function signedInRepo() {
  server.use(loginHandler());
  const repo = createAuthRepo(db);
  await repo.login('counter', 'right');
  return repo;
}

const outboxRow = (n: number) => ({
  id: newId(),
  kind: 'officer' as const,
  payloadJson: '{}',
  createdAt: '2026-12-03T00:00:00Z',
  attempts: 0,
  lastError: null,
  seq: n,
});

describe('login', () => {
  it('login_stores_refresh_token_and_role_only_and_returns_role', async () => {
    let sent: { username: string; password: string; deviceId: string } | undefined;
    server.use(
      http.post(`${BASE}/api/auth/login`, async ({ request }) => {
        sent = (await request.json()) as typeof sent;
        return HttpResponse.json(pair(1, 'Admin'));
      }),
    );
    const repo = createAuthRepo(db);
    expect(await repo.login('boss', 'pw')).toBe('Admin');

    expect(useSessionStore.getState().state).toBe('admin');
    const stored = await kvDump();
    expect(stored['busmis.refreshToken']).toBe('refresh-1');
    expect(stored['busmis.role']).toBe('Admin');
    expect(stored['deviceId']).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(stored)).not.toContain('access-1'); // access token lives in memory only
    expect(sent).toEqual({ username: 'boss', password: 'pw', deviceId: stored['deviceId'] });
  });

  it('keeps the same deviceId across sign-ins', async () => {
    const ids: string[] = [];
    server.use(
      http.post(`${BASE}/api/auth/login`, async ({ request }) => {
        ids.push(((await request.json()) as { deviceId: string }).deviceId);
        return HttpResponse.json(pair(1));
      }),
    );
    await createAuthRepo(db).login('a', 'b');
    await createAuthRepo(db).login('a', 'b');
    expect(ids[0]).toBe(ids[1]);
  });

  it('deviceId is created once and reused across openDb', async () => {
    const name = `dev-${Date.now()}`;
    const first = openDb(name);
    const id = await createAuthRepo(first).deviceId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await createAuthRepo(first).deviceId()).toBe(id);
    first.close();
    const second = openDb(name);
    try {
      expect(await createAuthRepo(second).deviceId()).toBe(id);
    } finally {
      second.close();
      await second.delete();
    }
  });

  it('maps officer role to the officer state', async () => {
    await signedInRepo();
    expect(useSessionStore.getState().state).toBe('officer');
  });

  it('wrong password throws ApiError 401 and stores no tokens', async () => {
    server.use(loginHandler());
    const repo = createAuthRepo(db);
    await expect(repo.login('counter', 'nope')).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(await kvKeys()).toEqual(['deviceId']);
    expect(useSessionStore.getState().state).toBe('signedOut');
  });

  it.each([
    ['no refresh token', { accessToken: 'a', role: 'Officer', expiresAt: '2026-12-03T10:30:00Z' }],
    ['an empty access token', { accessToken: '', refreshToken: 'r', role: 'Officer', expiresAt: '2026-12-03T10:30:00Z' }],
    ['an unknown role', { accessToken: 'a', refreshToken: 'r', role: 'Superuser', expiresAt: '2026-12-03T10:30:00Z' }],
    ['no expiry', { accessToken: 'a', refreshToken: 'r', role: 'Admin' }],
    ['no body', null],
  ])('a login answer with %s is BAD_RESPONSE and stores nothing', async (_label, body) => {
    server.use(http.post(`${BASE}/api/auth/login`, () => (body ? HttpResponse.json(body) : new HttpResponse(null, { status: 200 }))));
    const err = await createAuthRepo(db).login('a', 'b').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'BAD_RESPONSE' });
    expect(await kvKeys()).toEqual(['deviceId']);
    expect(useSessionStore.getState().state).toBe('signedOut');
  });

  it('rate limited login throws ApiError RATE_LIMITED', async () => {
    server.use(http.post(`${BASE}/api/auth/login`, () => HttpResponse.json({ code: 'RATE_LIMITED', detail: 'slow down' }, { status: 429 })));
    const err = await createAuthRepo(db).login('a', 'b').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, code: 'RATE_LIMITED', detail: 'slow down' });
  });

  it('network failure throws NetworkError', async () => {
    server.use(http.post(`${BASE}/api/auth/login`, () => HttpResponse.error()));
    await expect(createAuthRepo(db).login('a', 'b')).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('apiClient', () => {
  it('fails fast when the base URL is not configured', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    await expect(createAuthRepo(db).api.get('/api/anything')).rejects.toThrow('API base URL is not configured');
  });

  it('non-2xx without a code falls back to HTTP_<status>', async () => {
    const repo = await signedInRepo();
    server.use(http.get(`${BASE}/api/x`, () => new HttpResponse('boom', { status: 500 })));
    await expect(repo.api.get('/api/x')).rejects.toMatchObject({ status: 500, code: 'HTTP_500' });
  });

  it('a_401_triggers_one_refresh_then_retries', async () => {
    const repo = await signedInRepo();
    let refreshCalls = 0;
    const seen: string[] = [];
    server.use(
      http.post(`${BASE}/api/auth/refresh`, async ({ request }) => {
        refreshCalls++;
        expect(await request.json()).toEqual({ refreshToken: 'refresh-1' });
        return HttpResponse.json(pair(2));
      }),
      http.get(`${BASE}/api/data`, ({ request }) => {
        const auth = request.headers.get('authorization') ?? '';
        seen.push(auth);
        return auth === 'Bearer access-2' ? HttpResponse.json({ ok: true }) : HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
      }),
    );

    await expect(repo.api.get('/api/data')).resolves.toEqual({ ok: true });
    expect(refreshCalls).toBe(1);
    expect(seen).toEqual(['Bearer access-1', 'Bearer access-2']);
    expect((await kvDump())['busmis.refreshToken']).toBe('refresh-2');
    expect(JSON.stringify(await kvDump())).not.toContain('access-2');
    expect(useSessionStore.getState().state).toBe('officer');
  });

  it('a retry that is still 401 gives up without a second refresh', async () => {
    const repo = await signedInRepo();
    let refreshCalls = 0;
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => {
        refreshCalls++;
        return HttpResponse.json(pair(2));
      }),
      http.get(`${BASE}/api/data`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
    );
    await expect(repo.api.get('/api/data')).rejects.toMatchObject({ status: 401 });
    expect(refreshCalls).toBe(1);
    expect(useSessionStore.getState().state).toBe('expired');
    expect(await kvKeys()).toEqual(ENDED);
  });

  it('concurrent 401s share a single refresh', async () => {
    const repo = await signedInRepo();
    let refreshCalls = 0;
    server.use(
      http.post(`${BASE}/api/auth/refresh`, async () => {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 30));
        return HttpResponse.json(pair(2));
      }),
      http.get(`${BASE}/api/data`, ({ request }) =>
        request.headers.get('authorization') === 'Bearer access-2'
          ? HttpResponse.json({ ok: true })
          : HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 }),
      ),
    );
    const results = await Promise.all([repo.api.get('/api/data'), repo.api.get('/api/data'), repo.api.get('/api/data')]);
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
  });

  it('expired refresh sets session expired but keeps outbox', async () => {
    const repo = await signedInRepo();
    await db.outbox.bulkAdd([outboxRow(1)]);
    await db.kv.put({ key: 'dutyOfficerId', value: 'o1' });
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
      http.get(`${BASE}/api/data`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
    );

    await expect(repo.api.get('/api/data')).rejects.toMatchObject({ status: 401 });

    expect(useSessionStore.getState().state).toBe('expired');
    expect(await db.outbox.count()).toBe(1);
    expect((await kvDump())['dutyOfficerId']).toBe('o1');
    expect((await kvDump())['busmis.refreshToken']).toBeUndefined();
    expect(await db.entries.count()).toBe(0);
  });

  it('a network error during refresh keeps the current state', async () => {
    const repo = await signedInRepo();
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => HttpResponse.error()),
      http.get(`${BASE}/api/data`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
    );
    await expect(repo.api.get('/api/data')).rejects.toBeInstanceOf(NetworkError);
    expect(useSessionStore.getState().state).toBe('officer');
    expect((await kvDump())['busmis.refreshToken']).toBe('refresh-1');
  });

  it('a refresh answer without tokens is BAD_RESPONSE and keeps the current session', async () => {
    const repo = await signedInRepo();
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => HttpResponse.json({ accessToken: 'access-2' })),
      http.get(`${BASE}/api/data`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
    );
    await expect(repo.api.get('/api/data')).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    expect(useSessionStore.getState().state).toBe('officer');
    expect((await kvDump())['busmis.refreshToken']).toBe('refresh-1');
  });

  it('a server error during refresh keeps the current state', async () => {
    const repo = await signedInRepo();
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => HttpResponse.json({ code: 'INTERNAL' }, { status: 500 })),
      http.get(`${BASE}/api/data`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
    );
    await expect(repo.api.get('/api/data')).rejects.toMatchObject({ status: 500 });
    expect(useSessionStore.getState().state).toBe('officer');
  });
});

describe('logout', () => {
  it('logout keeps outbox', async () => {
    const repo = await signedInRepo();
    await db.outbox.bulkAdd([outboxRow(1), outboxRow(2)]);
    await db.kv.put({ key: 'dutyOfficerId', value: 'o1' });
    let logoutBody: unknown;
    let logoutAuth: string | null = null;
    server.use(
      http.post(`${BASE}/api/auth/logout`, async ({ request }) => {
        logoutBody = await request.json();
        logoutAuth = request.headers.get('authorization');
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(repo.logout()).resolves.toEqual({ pending: 2 });

    await vi.waitFor(() => expect(logoutBody).toEqual({ refreshToken: 'refresh-1' })); // sent in the background
    expect(logoutAuth).toBe('Bearer access-1');
    expect(useSessionStore.getState().state).toBe('signedOut');
    const stored = await kvDump();
    expect(stored['busmis.refreshToken']).toBeUndefined();
    expect(stored['busmis.role']).toBeUndefined();
    expect(stored['dutyOfficerId']).toBeUndefined();
    expect(await db.outbox.count()).toBe(2);
  });

  it('logout_clears_the_duty_officer_only_when_it_signs_out', async () => {
    const repo = await signedInRepo();
    await db.kv.put({ key: DUTY_OFFICER_KEY, value: 'officer-a' });
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
      http.get(`${BASE}/api/data`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
      http.post(`${BASE}/api/auth/logout`, () => new HttpResponse(null, { status: 204 })),
    );

    await expect(repo.api.get('/api/data')).rejects.toMatchObject({ status: 401 });
    expect(useSessionStore.getState().state).toBe('expired');
    expect((await db.kv.get(DUTY_OFFICER_KEY))?.value).toBe('officer-a'); // expiry keeps it

    await repo.logout();
    expect(await db.kv.get(DUTY_OFFICER_KEY)).toBeUndefined();
  });

  it('logout after an access token expired revokes the refresh token issued by the refresh', async () => {
    const repo = await signedInRepo();
    const revoked: unknown[] = [];
    server.use(
      http.post(`${BASE}/api/auth/refresh`, async ({ request }) => {
        expect(await request.json()).toEqual({ refreshToken: 'refresh-1' });
        return HttpResponse.json(pair(2));
      }),
      http.post(`${BASE}/api/auth/logout`, async ({ request }) => {
        if (request.headers.get('authorization') !== 'Bearer access-2') {
          return HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
        }
        revoked.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(repo.logout()).resolves.toEqual({ pending: 0 });
    await vi.waitFor(() => expect(revoked).toEqual([{ refreshToken: 'refresh-2' }]));
    expect(useSessionStore.getState().state).toBe('signedOut');
    expect(await kvKeys()).toEqual(ENDED);
  });

  it('signing out does not wait on a slow revoke: tokens and duty officer are gone before it answers', async () => {
    const repo = await signedInRepo();
    await db.kv.put({ key: DUTY_OFFICER_KEY, value: 'officer-a' });
    await db.outbox.bulkAdd([outboxRow(1)]);
    let release!: () => void;
    const hold = new Promise<void>((r) => {
      release = r;
    });
    let revoked: unknown;
    server.use(
      http.post(`${BASE}/api/auth/logout`, async ({ request }) => {
        await hold; // a sleeping API
        revoked = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(repo.logout()).resolves.toEqual({ pending: 1 }); // returns while the revoke is still waiting
    expect(revoked).toBeUndefined();
    expect(useSessionStore.getState().state).toBe('signedOut');
    expect(await kvKeys()).toEqual(ENDED);
    expect(await db.kv.get(DUTY_OFFICER_KEY)).toBeUndefined();

    release();
    await vi.waitFor(() => expect(revoked).toEqual({ refreshToken: 'refresh-1' })); // and it still goes out
  });

  it('a revoke that fails in the background is swallowed', async () => {
    const repo = await signedInRepo();
    server.use(http.post(`${BASE}/api/auth/logout`, () => HttpResponse.json({ code: 'INTERNAL' }, { status: 500 })));
    await expect(repo.logout()).resolves.toEqual({ pending: 0 });
    await new Promise((r) => setTimeout(r, 20)); // no unhandled rejection
    expect(useSessionStore.getState().state).toBe('signedOut');
  });

  it('signs out with an empty outbox and ignores network errors', async () => {
    const repo = await signedInRepo();
    server.use(http.post(`${BASE}/api/auth/logout`, () => HttpResponse.error()));
    await expect(repo.logout()).resolves.toEqual({ pending: 0 });
    expect(useSessionStore.getState().state).toBe('signedOut');
    expect(await kvKeys()).toEqual(ENDED);
  });
});

describe('logout during a sync', () => {
  it('a session that expires after sign-out does not show the expired notice', async () => {
    const repo = await signedInRepo();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let started!: () => void;
    const inFlight = new Promise<void>((r) => {
      started = r;
    });
    server.use(
      http.get(`${BASE}/api/data`, async () => {
        started();
        await gate;
        return HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
      }),
      http.post(`${BASE}/api/auth/logout`, () => new HttpResponse(null, { status: 204 })),
    );

    const call = repo.api.get('/api/data').catch((e: unknown) => e);
    await inFlight;
    await expect(repo.logout()).resolves.toEqual({ pending: 0 });
    release();

    expect(await call).toMatchObject({ status: 401 }); // no refresh token left
    expect(useSessionStore.getState()).toMatchObject({ state: 'signedOut', ready: true });
  });
});

describe('restore', () => {
  it('app_opens_counter_flow_offline_with_stored_officer_session', async () => {
    await signedInRepo();
    useSessionStore.setState({ state: 'signedOut', ready: false });
    let requests = 0;
    server.events.on('request:start', () => requests++);

    await createAuthRepo(db).restore(); // a new app start, no network handlers registered

    expect(useSessionStore.getState()).toMatchObject({ state: 'officer', ready: true });
    expect(requests).toBe(0);
    server.events.removeAllListeners();
  });

  it('restores admin and signedOut', async () => {
    server.use(loginHandler('Admin'));
    await createAuthRepo(db).login('boss', 'right');
    useSessionStore.setState({ state: 'signedOut', ready: false });
    await createAuthRepo(db).restore();
    expect(useSessionStore.getState().state).toBe('admin');

    await db.kv.delete('busmis.refreshToken');
    await createAuthRepo(db).restore();
    expect(useSessionStore.getState()).toMatchObject({ state: 'signedOut', ready: true });
  });
});

describe('a refresh that answers late', () => {
  /** A promise and the function that settles it. */
  const gate = () => {
    let open!: () => void;
    const wait = new Promise<void>((r) => {
      open = r;
    });
    return { wait, open };
  };

  /**
   * Signed in as pair 1 with two items waiting to upload. /api/data accepts only an access token issued after it, so
   * the first call refreshes; that refresh is held until `refresh.open()` and then answers `answer`. A second sign-in
   * gets pair 3. `revoked` collects the refresh tokens sent to sign-out.
   */
  async function setup(answer: () => Response = () => HttpResponse.json(pair(2))) {
    let logins = 0;
    server.use(http.post(`${BASE}/api/auth/login`, () => HttpResponse.json(pair(logins++ === 0 ? 1 : 3))));
    const repo = createAuthRepo(db);
    await repo.login('counter', 'right');
    const rows = [outboxRow(1), outboxRow(2)];
    await db.outbox.bulkAdd(rows);
    const started = gate();
    const refresh = gate();
    const revoked: string[] = [];
    const sent: (string | null)[] = [];
    server.use(
      http.post(`${BASE}/api/auth/refresh`, async () => {
        started.open();
        await refresh.wait;
        return answer();
      }),
      http.post(`${BASE}/api/auth/logout`, async ({ request }) => {
        revoked.push(((await request.json()) as { refreshToken: string }).refreshToken);
        return new HttpResponse(null, { status: 204 });
      }),
      http.get(`${BASE}/api/data`, ({ request }) => {
        const auth = request.headers.get('authorization');
        sent.push(auth);
        return auth && auth !== 'Bearer access-1' ? HttpResponse.json({ ok: true }) : HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
      }),
    );
    const outboxUntouched = async () => expect(await db.outbox.orderBy('seq').toArray()).toEqual(rows);
    return { repo, started, refresh, revoked, sent, outboxUntouched };
  }

  it('after sign-out stores nothing, revokes the new pair, and the next start is signed out', async () => {
    const { repo, started, refresh, revoked, sent, outboxUntouched } = await setup();
    const call = repo.api.get('/api/data').catch((e: unknown) => e);
    await started.wait;
    await repo.logout();
    refresh.open();

    expect(await call).toMatchObject({ status: 401 });
    expect(sent.at(-1)).toBeNull(); // nothing kept in memory either
    expect(await kvKeys()).toEqual(ENDED);
    await vi.waitFor(() => expect(revoked).toContain('refresh-2'));
    await createAuthRepo(db).restore();
    expect(useSessionStore.getState().state).toBe('signedOut');
    await outboxUntouched();
  });

  it('after sign-out and a new sign-in leaves the new tokens alone', async () => {
    const { repo, started, refresh, revoked, sent, outboxUntouched } = await setup();
    const call = repo.api.get('/api/data').catch((e: unknown) => e);
    await started.wait;
    await repo.logout();
    await repo.login('counter', 'right');
    refresh.open();
    await call;

    expect((await kvDump())['busmis.refreshToken']).toBe('refresh-3');
    sent.length = 0;
    await repo.api.get('/api/data');
    expect(sent).toEqual(['Bearer access-3']);
    await vi.waitFor(() => expect(revoked).toContain('refresh-2'));
    expect(revoked).not.toContain('refresh-3');
    expect(useSessionStore.getState().state).toBe('officer');
    await outboxUntouched();
  });

  it('with a refusal does not end a sign-in made since', async () => {
    const { repo, started, refresh, outboxUntouched } = await setup(() => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 }));
    const call = repo.api.get('/api/data').catch((e: unknown) => e);
    await started.wait;
    await repo.logout();
    await repo.login('counter', 'right');
    refresh.open();

    expect(await call).toMatchObject({ status: 401 });
    expect((await kvDump())['busmis.refreshToken']).toBe('refresh-3');
    expect(useSessionStore.getState().state).toBe('officer');
    await outboxUntouched();
  });

  it('when sign-out lands while the new pair is being written, leaves nothing stored', async () => {
    const { repo, refresh, revoked, sent, outboxUntouched } = await setup();
    const put = db.kv.bulkPut.bind(db.kv);
    let out: Promise<unknown> | undefined;
    vi.spyOn(db.kv, 'bulkPut').mockImplementation(((...args: Parameters<typeof put>) => {
      out = Dexie.ignoreTransaction(() => repo.logout());
      return put(...args);
    }) as typeof put);
    refresh.open();
    await repo.api.get('/api/data').catch((e: unknown) => e);
    expect(out).toBeDefined();
    await out;

    expect(await kvKeys()).toEqual(ENDED);
    expect(sent).not.toContain('Bearer access-2');
    await repo.api.get('/api/data').catch((e: unknown) => e); // a new refresh: there is no token to make it with
    expect(sent.at(-1)).toBeNull(); // and nothing is left in memory
    await vi.waitFor(() => expect(revoked).toContain('refresh-2'));
    expect(useSessionStore.getState().state).toBe('signedOut');
    await outboxUntouched();
  });

  it('with nothing in between stores the new pair as before', async () => {
    const { repo, refresh, revoked, sent, outboxUntouched } = await setup();
    refresh.open();

    await expect(repo.api.get('/api/data')).resolves.toEqual({ ok: true });
    expect(sent).toEqual(['Bearer access-1', 'Bearer access-2']);
    expect((await kvDump())['busmis.refreshToken']).toBe('refresh-2');
    expect(revoked).toEqual([]);
    await outboxUntouched();
  });
});

describe('the page and the service worker (or a second tab) on one database', () => {
  /**
   * Two auth objects on two connections to one database. The first sign-in is pair 1 (with two items waiting), the next
   * pair 3 as Admin. /api/data accepts access tokens 2, 3, 4 and 5. Each refresh waits to be released and then gets the
   * next answer given; `refreshed` lists the refresh tokens sent.
   */
  async function setup(options: AuthOptions = {}) {
    let logins = 0;
    server.use(http.post(`${BASE}/api/auth/login`, () => HttpResponse.json(logins++ === 0 ? pair(1) : pair(3, 'Admin'))));
    const page = createAuthRepo(db, options);
    await page.login('counter', 'right');
    const rows = [outboxRow(1), outboxRow(2)];
    await db.outbox.bulkAdd(rows);

    const workerDb = openDb(db.name);
    onTestFinished(() => workerDb.close());
    const worker = createAuthRepo(workerDb, options);

    const refreshed: string[] = [];
    const revoked: string[] = [];
    const held: ((answer: Response) => void)[] = [];
    server.use(
      http.post(`${BASE}/api/auth/refresh`, async ({ request }) => {
        refreshed.push(((await request.json()) as { refreshToken: string }).refreshToken);
        return new Promise<Response>((r) => held.push(r));
      }),
      http.post(`${BASE}/api/auth/logout`, async ({ request }) => {
        revoked.push(((await request.json()) as { refreshToken: string }).refreshToken);
        return new HttpResponse(null, { status: 204 });
      }),
      http.get(`${BASE}/api/data`, ({ request }) =>
        /^Bearer access-[2-5]$/.test(request.headers.get('authorization') ?? '')
          ? HttpResponse.json({ ok: true })
          : HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 }),
      ),
    );
    /** Answers the n-th refresh (from 0) once it has arrived. */
    const answer = async (n: number, response: Response) => {
      await vi.waitFor(() => expect(held.length).toBeGreaterThan(n));
      held[n]!(response);
    };
    /** A call that has to refresh; settles to its result or its error. */
    const call = (repo: typeof page) => repo.api.get('/api/data').catch((e: unknown) => e);
    const outboxUntouched = async () => expect(await db.outbox.orderBy('seq').toArray()).toEqual(rows);
    const token = async () => (await kvDump())['busmis.refreshToken'];
    return { page, worker, refreshed, revoked, held, answer, call, outboxUntouched, token };
  }

  const ok = (n: number) => HttpResponse.json(pair(n));
  const refused = () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const restart = async () => {
    useSessionStore.setState({ state: 'signedOut', ready: false });
    await createAuthRepo(db).restore();
    return useSessionStore.getState().state;
  };

  it('sign-out on the page holds when the worker refresh answers afterwards', async () => {
    const t = await setup();
    const sync = t.call(t.worker);
    await vi.waitFor(() => expect(t.held).toHaveLength(1));
    await t.page.logout();
    await t.answer(0, ok(2));
    await sync;

    expect(await kvKeys()).toEqual(ENDED);
    await vi.waitFor(() => expect(t.revoked).toContain('refresh-2'));
    expect(await restart()).toBe('signedOut');
    await t.outboxUntouched();
  });

  it('a new sign-in on the page survives the worker refresh answering 200 afterwards', async () => {
    const t = await setup();
    const sync = t.call(t.worker);
    await vi.waitFor(() => expect(t.held).toHaveLength(1));
    await t.page.logout();
    await t.page.login('admin', 'right');
    await t.answer(0, ok(2));
    await sync;

    expect(await kvDump()).toMatchObject({ 'busmis.refreshToken': 'refresh-3', 'busmis.role': 'Admin' });
    await vi.waitFor(() => expect(t.revoked).toContain('refresh-2'));
    expect(t.revoked).not.toContain('refresh-3');
    await t.outboxUntouched();
  });

  it('a new sign-in on the page survives the worker refresh being refused afterwards', async () => {
    const t = await setup();
    const sync = t.call(t.worker);
    await vi.waitFor(() => expect(t.held).toHaveLength(1));
    await t.page.logout();
    await t.page.login('admin', 'right');
    await t.answer(0, refused());
    expect(await sync).toMatchObject({ status: 401 });

    expect(await t.token()).toBe('refresh-3');
    expect(useSessionStore.getState().state).toBe('admin');
    await t.outboxUntouched();
  });

  it('a refusal of a token the page has since renewed keeps the good one, and asks once more with it', async () => {
    const t = await setup();
    const sync = t.call(t.worker);
    await vi.waitFor(() => expect(t.held).toHaveLength(1));
    const front = t.call(t.page);
    await t.answer(1, ok(2));
    expect(await front).toEqual({ ok: true });

    await t.answer(0, refused());
    await t.answer(2, ok(4));
    expect(await sync).toEqual({ ok: true });
    expect(t.refreshed).toEqual(['refresh-1', 'refresh-1', 'refresh-2']);
    expect(await t.token()).toBe('refresh-4');
    expect(useSessionStore.getState().state).toBe('officer');
    expect(t.revoked).toEqual([]);
    await t.outboxUntouched();
  });

  it('when both refresh the same session, both pairs are stored in turn and none is revoked', async () => {
    const t = await setup();
    const sync = t.call(t.worker);
    await vi.waitFor(() => expect(t.held).toHaveLength(1));
    const front = t.call(t.page);
    await t.answer(1, ok(2));
    expect(await front).toEqual({ ok: true });
    await t.answer(0, ok(4));
    expect(await sync).toEqual({ ok: true });

    expect(await t.token()).toBe('refresh-4');
    expect(t.revoked).toEqual([]);
    expect(await restart()).toBe('officer');
    await t.outboxUntouched();
  });

  it('when the worker has already ended a refused session, the page shows it as expired too', async () => {
    const t = await setup();
    const front = t.call(t.page);
    await vi.waitFor(() => expect(t.held).toHaveLength(1));
    const sync = t.call(t.worker);
    await t.answer(1, refused());
    await sync;
    expect(await t.token()).toBeUndefined();
    useSessionStore.setState({ state: 'officer', ready: true }); // the worker has a store of its own

    await t.answer(0, refused());
    expect(await front).toMatchObject({ status: 401 });
    expect(useSessionStore.getState().state).toBe('expired');
    await t.outboxUntouched();
  });

  describe('with Web Locks', () => {
    /** Both ask at once; resolves when the first refresh has been sent and the other waits for the lock. */
    async function both(options: AuthOptions = {}) {
      const locks = queueLockManager();
      onTestFinished(setNavigatorLocks(locks));
      const t = await setup(options);
      const front = t.call(t.page);
      await vi.waitFor(() => expect(t.held).toHaveLength(1));
      const sync = t.call(t.worker);
      await vi.waitFor(() => expect(locks.requested).toEqual([REFRESH_LOCK_NAME, REFRESH_LOCK_NAME]));
      return { ...t, locks, front, sync };
    }

    it('two refreshes at once go one after the other, the second with the renewed token, and both sides stay signed in', async () => {
      const t = await both();
      expect(t.refreshed).toEqual(['refresh-1']); // the second has sent nothing yet
      await t.answer(0, ok(2));
      expect(await t.front).toEqual({ ok: true });
      await t.answer(1, ok(4));
      expect(await t.sync).toEqual({ ok: true });

      expect(t.refreshed).toEqual(['refresh-1', 'refresh-2']);
      expect(await t.token()).toBe('refresh-4');
      expect(JSON.stringify(await kvDump())).not.toContain('access-');
      expect(t.revoked).toEqual([]);
      expect(useSessionStore.getState().state).toBe('officer');
      expect(await restart()).toBe('officer');
      expect(t.locks.isHeld(REFRESH_LOCK_NAME)).toBe(false);
      await t.outboxUntouched();
    });

    it('another tab signing out while this one waits for the lock leaves this one without an access token', async () => {
      const t = await both();
      const sent: (string | null)[] = [];
      server.use(
        http.get(`${BASE}/api/data`, ({ request }) => {
          sent.push(request.headers.get('authorization'));
          return HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
        }),
      );
      await createAuthRepo(db).logout(); // a third tab
      await t.answer(0, ok(2));
      expect(await t.sync).toMatchObject({ status: 401 });
      await t.front;

      expect(t.refreshed).toEqual(['refresh-1']); // the waiting one found no token to send
      await t.call(t.worker);
      expect(sent.at(-1)).toBeNull();
      expect(sent).not.toContain('Bearer access-2');
      expect(await kvKeys()).toEqual(ENDED);
      await vi.waitFor(() => expect(t.revoked).toContain('refresh-2'));
      expect(await restart()).toBe('signedOut');
      await t.outboxUntouched();
    });

    it('the lock is released when a refresh fails, and the next one asks for itself', async () => {
      const t = await both();
      await t.answer(0, HttpResponse.json({ code: 'INTERNAL' }, { status: 500 }));
      expect(await t.front).toMatchObject({ status: 500 });
      await t.answer(1, ok(2));
      expect(await t.sync).toEqual({ ok: true });
      expect(t.refreshed).toEqual(['refresh-1', 'refresh-1']);
      expect(useSessionStore.getState().state).toBe('officer');
    });

    it('a holder that never answers holds the other up only for the longest wait', async () => {
      const t = await both({ lockWaitMs: 60 });
      expect(t.refreshed).toHaveLength(1); // still waiting
      await t.answer(1, ok(2));
      expect(await t.sync).toEqual({ ok: true });
      expect(await t.token()).toBe('refresh-2');
      expect(t.locks.isHeld(REFRESH_LOCK_NAME)).toBe(true); // the first still hangs
      await t.outboxUntouched();

      await t.answer(0, refused()); // and a refusal at last does not end the renewed session
      await t.answer(2, ok(4));
      expect(await t.front).toEqual({ ok: true });
      expect(useSessionStore.getState().state).toBe('officer');
    });

    it('a refresh whose request hangs times out and lets go of the lock', async () => {
      const t = await both({ timeoutMs: 80 });
      expect(await t.front).toBeInstanceOf(NetworkError);
      await vi.waitFor(() => expect(t.refreshed).toHaveLength(3)); // two tries, then the other side's
      await t.answer(2, ok(2));
      expect(await t.sync).toEqual({ ok: true });
      expect(useSessionStore.getState().state).toBe('officer');
    });

    it('sign-out does not wait for the lock, and holds when both refreshes go on afterwards', async () => {
      const t = await both();
      await expect(t.page.logout()).resolves.toEqual({ pending: 2 });
      expect(t.locks.isHeld(REFRESH_LOCK_NAME)).toBe(true); // it did not need the lock
      expect(await kvKeys()).toEqual(ENDED);

      await t.answer(0, ok(2));
      expect(await t.front).toMatchObject({ status: 401 });
      expect(await t.sync).toMatchObject({ status: 401 });
      expect(await kvKeys()).toEqual(ENDED);
      expect(t.refreshed).toEqual(['refresh-1']);
      await vi.waitFor(() => expect(t.revoked).toContain('refresh-2'));
      expect(useSessionStore.getState().state).toBe('signedOut');
      expect(await restart()).toBe('signedOut');
      await t.outboxUntouched();
    });

    it('a lock manager that refuses is as good as none', async () => {
      onTestFinished(setNavigatorLocks({ request: () => Promise.reject(new DOMException('no', 'SecurityError')) }));
      const t = await setup();
      const front = t.call(t.page);
      await t.answer(0, ok(2));
      expect(await front).toEqual({ ok: true });
      expect(t.refreshed).toEqual(['refresh-1']);
    });
  });

  it('without Web Locks both refresh at once, as before', async () => {
    onTestFinished(setNavigatorLocks(undefined));
    const t = await setup();
    const front = t.call(t.page);
    const sync = t.call(t.worker);
    await vi.waitFor(() => expect(t.refreshed).toEqual(['refresh-1', 'refresh-1']));
    await t.answer(0, ok(2));
    await t.answer(1, ok(4));
    expect(await front).toEqual({ ok: true });
    expect(await sync).toEqual({ ok: true });
    expect(useSessionStore.getState().state).toBe('officer');
  });
});

describe('a refresh that starts while signing out', () => {
  it('stores nothing: the next start is signed out', async () => {
    server.use(loginHandler());
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    const asked: string[] = [];
    // Answers in microtasks, so the 401 and the refresh start between sign-out's read and its delete.
    const answer = (status: number, body: unknown) => ({ status, statusText: '', text: async () => JSON.stringify(body) }) as Response;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === '/api/auth/login') return answer(200, pair(1));
      if (path === '/api/auth/refresh') {
        asked.push(String(init.body));
        await held;
        return answer(200, pair(2));
      }
      return path === '/api/auth/logout' ? answer(204, null) : answer(401, { code: 'UNAUTHORIZED' });
    }) as unknown as typeof fetch;
    const repo = createAuthRepo(db, { fetch: fakeFetch });
    await repo.login('counter', 'right');
    await db.outbox.bulkAdd([outboxRow(1)]);

    const out = repo.logout();
    const call = repo.api.get('/api/data').catch((e: unknown) => e);
    await out;
    release();
    await call;

    expect(await kvKeys()).toEqual(ENDED);
    expect(await db.outbox.count()).toBe(1);
  });
});

describe('an install from before the session id', () => {
  it('stays signed in through a refresh and a restart', async () => {
    await db.kv.bulkPut([
      { key: 'busmis.refreshToken', value: 'refresh-1' },
      { key: 'busmis.role', value: 'Officer' },
    ]);
    await db.outbox.bulkAdd([outboxRow(1)]);
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => HttpResponse.json(pair(2))),
      http.get(`${BASE}/api/data`, ({ request }) =>
        request.headers.get('authorization') === 'Bearer access-2' ? HttpResponse.json({ ok: true }) : HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 }),
      ),
    );
    const repo = createAuthRepo(db);
    await repo.restore();
    await expect(repo.api.get('/api/data')).resolves.toEqual({ ok: true });
    expect((await kvDump())['busmis.refreshToken']).toBe('refresh-2');
    expect((await kvDump())['busmis.sessionId']).toBeUndefined();

    useSessionStore.setState({ state: 'signedOut', ready: false });
    await createAuthRepo(db).restore();
    expect(useSessionStore.getState().state).toBe('officer');
    expect(await db.outbox.count()).toBe(1);
  });
});
