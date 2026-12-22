// @vitest-environment node
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, isServerStarting, NetworkError, REQUEST_TIMEOUT_MS, type AuthHooks, type TokenPair } from '@/api/apiClient';

const BASE = 'http://api.test';
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
});
afterAll(() => server.close());

const hooks: AuthHooks = {
  getAccessToken: async () => 'access',
  getRefreshToken: async () => 'refresh',
  onTokens: async () => {},
  onExpired: () => {},
};

const client = (h: AuthHooks = hooks, extra: { timeoutMs?: number } = {}) => createApiClient(h, { baseUrl: BASE, ...extra });

describe('apiClient timeout and response checks (R28)', () => {
  it('gives every request 20 seconds by default', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(20_000);
  });

  it('a request with no answer within the timeout fails with NetworkError', async () => {
    server.use(
      http.get(`${BASE}/api/slow`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const api = client(hooks, { timeoutMs: 50 });
    const started = Date.now();
    const err = (await api.get('/api/slow').catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(NetworkError);
    expect(err.message).toMatch(/timed out/i);
    expect(err).toMatchObject({ timedOut: true });
    expect(isServerStarting(err)).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('a timeout is told apart from a failed connection, and from being offline', async () => {
    server.use(http.get(`${BASE}/api/dead`, () => HttpResponse.error()));
    const refused = (await client().get('/api/dead').catch((e: unknown) => e)) as NetworkError;
    expect(refused).toBeInstanceOf(NetworkError);
    expect(refused.timedOut).toBe(false);
    expect(isServerStarting(refused)).toBe(false);

    const timeout = new NetworkError('slow', true);
    vi.stubGlobal('navigator', { onLine: true });
    expect(isServerStarting(timeout)).toBe(true);
    vi.stubGlobal('navigator', { onLine: false }); // the browser says offline: no sleeping server
    expect(isServerStarting(timeout)).toBe(false);
    vi.unstubAllGlobals();
    expect(isServerStarting(new Error('x'))).toBe(false);
  });

  it('a 2xx whose body is not JSON fails with ApiError BAD_RESPONSE', async () => {
    server.use(http.get(`${BASE}/api/garbled`, () => new HttpResponse('<html>proxy login</html>', { status: 200 })));
    const err = await client().get('/api/garbled').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 200, code: 'BAD_RESPONSE' });
  });

  it('an empty 2xx body and a 204 still resolve to undefined', async () => {
    server.use(
      http.get(`${BASE}/api/empty`, () => new HttpResponse('', { status: 200 })),
      http.get(`${BASE}/api/none`, () => new HttpResponse(null, { status: 204 })),
    );
    const api = client();
    await expect(api.get('/api/empty')).resolves.toBeUndefined();
    await expect(api.get('/api/none')).resolves.toBeUndefined();
  });

  it('a fast answer is not affected by the timeout', async () => {
    server.use(http.get(`${BASE}/api/ok`, () => HttpResponse.json({ ok: 1 })));
    await expect(client(hooks, { timeoutMs: 1_000 }).get('/api/ok')).resolves.toEqual({ ok: 1 });
  });

  it('fails fast when the base URL is not configured', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    try {
      await expect(createApiClient(hooks).get('/api/anything')).rejects.toThrow('API base URL is not configured');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('request aborts after 20 s', async () => {
    vi.useFakeTimers();
    const seen: AbortSignal[] = [];
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal as AbortSignal;
        seen.push(signal);
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })) as unknown as typeof fetch;
    const pending = createApiClient(hooks, { baseUrl: BASE, fetch: hanging })
      .get('/api/hang')
      .catch((e: unknown) => e);

    await vi.advanceTimersByTimeAsync(19_999);
    expect(seen[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen[0]?.aborted).toBe(true);
    const err = (await pending) as Error;
    expect(err).toBeInstanceOf(NetworkError);
    expect(err.message).toMatch(/timed out after 20000 ms/);
  });
});

describe('refresh on 401 (sync contract section 1)', () => {
  const pair = (n: number): TokenPair => ({
    accessToken: `access-${n}`,
    refreshToken: `refresh-${n}`,
    role: 'Officer',
    expiresAt: '2026-12-03T10:30:00Z',
  });

  function stateful() {
    let access = 'access-1';
    let refresh = 'refresh-1';
    const h: AuthHooks = {
      getAccessToken: async () => access,
      getRefreshToken: async () => refresh,
      onTokens: async (p) => {
        access = p.accessToken;
        refresh = p.refreshToken;
      },
      onExpired: vi.fn(),
    };
    return h;
  }

  const dataHandler = () =>
    http.get(`${BASE}/api/data`, ({ request }) =>
      request.headers.get('authorization') === 'Bearer access-2'
        ? HttpResponse.json({ ok: true })
        : HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 }),
    );

  it('refresh retried once with the same token after a lost response', async () => {
    const tokens: string[] = [];
    server.use(
      http.post(`${BASE}/api/auth/refresh`, async ({ request }) => {
        tokens.push(((await request.json()) as { refreshToken: string }).refreshToken);
        return tokens.length === 1 ? HttpResponse.error() : HttpResponse.json(pair(2));
      }),
      dataHandler(),
    );
    const h = stateful();
    await expect(client(h).get('/api/data')).resolves.toEqual({ ok: true });
    expect(tokens).toEqual(['refresh-1', 'refresh-1']);
  });

  it('a refresh lost twice gives up with NetworkError and keeps the session', async () => {
    let calls = 0;
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => {
        calls++;
        return HttpResponse.error();
      }),
      dataHandler(),
    );
    const h = stateful();
    await expect(client(h).get('/api/data')).rejects.toBeInstanceOf(NetworkError);
    expect(calls).toBe(2);
    expect(h.onExpired).not.toHaveBeenCalled();
  });

  it('parallel 401s share one refresh', async () => {
    let calls = 0;
    server.use(
      http.post(`${BASE}/api/auth/refresh`, async () => {
        calls++;
        await delay(30);
        return HttpResponse.json(pair(2));
      }),
      dataHandler(),
    );
    const api = client(stateful());
    const results = await Promise.all([api.get('/api/data'), api.get('/api/data'), api.get('/api/data')]);
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(calls).toBe(1);
  });

  it('a refused refresh token ends the session', async () => {
    server.use(
      http.post(`${BASE}/api/auth/refresh`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
      dataHandler(),
    );
    const h = stateful();
    await expect(client(h).get('/api/data')).rejects.toMatchObject({ status: 401 });
    expect(h.onExpired).toHaveBeenCalledTimes(1);
  });
});

describe('getFile body timeout', () => {
  /** An answer whose headers come at once and whose body takes `bodyMs`, then holds `text`. */
  const slowBody = (bodyMs: number, text = 'a,b\n'): typeof fetch =>
    ((_url: string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      const stream = new ReadableStream({
        start(controller) {
          const t = setTimeout(() => {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
          }, bodyMs);
          signal.addEventListener('abort', () => {
            clearTimeout(t);
            controller.error(new DOMException('aborted', 'AbortError'));
          });
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'Content-Disposition': 'attachment; filename=x.csv' } }));
    }) as unknown as typeof fetch;

  it('a body slower than the 20 s request timeout still arrives', async () => {
    const api = createApiClient(hooks, { baseUrl: BASE, fetch: slowBody(120), timeoutMs: 50, bodyTimeoutMs: 1_000 });
    const { blob, filename } = await api.getFile('/api/f');
    expect(await blob.text()).toBe('a,b\n');
    expect(filename).toBe('x.csv');
  });

  it('a body that never finishes fails as ApiError BODY_TIMEOUT, not as a sleeping server', async () => {
    const api = createApiClient(hooks, { baseUrl: BASE, fetch: slowBody(10_000), timeoutMs: 50, bodyTimeoutMs: 150 });
    const err = await api.getFile('/api/f').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'BODY_TIMEOUT' });
    expect(isServerStarting(err)).toBe(false);
  });
});

describe('a refused refresh', () => {
  it('asks once more when the hook says the token was renewed elsewhere, and only once', async () => {
    const sent: string[] = [];
    let token = 'refresh-a';
    server.use(
      http.get(`${BASE}/api/data`, () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })),
      http.post(`${BASE}/api/auth/refresh`, async ({ request }) => {
        sent.push(((await request.json()) as { refreshToken: string }).refreshToken);
        return HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
      }),
    );
    const onExpired = vi.fn(async () => {
      token = 'refresh-b';
      return true;
    });
    await expect(client({ ...hooks, getRefreshToken: async () => token, onExpired }).get('/api/data')).rejects.toMatchObject({ status: 401 });
    expect(sent).toEqual(['refresh-a', 'refresh-b']);
    expect(onExpired).toHaveBeenCalledTimes(2);
  });
});
