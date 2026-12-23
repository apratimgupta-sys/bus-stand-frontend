/** The server answered with a non-2xx status. `code` is the ProblemDetails code, or HTTP_<status>. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail: string,
  ) {
    super(detail || code);
    this.name = 'ApiError';
  }
}

/** The request never got a complete answer (offline, DNS, timeout). */
export class NetworkError extends Error {
  constructor(
    message = 'Network request failed',
    /** The request ran into the client timeout (as opposed to failing outright). */
    public readonly timedOut = false,
  ) {
    super(message);
    this.name = 'NetworkError';
  }
}

/**
 * The failure looks like a sleeping server (the free Render API takes 30-60 s to wake, longer than the
 * client timeout) and not like a missing connection: it timed out while the browser says it is online.
 */
export function isServerStarting(e: unknown): boolean {
  return e instanceof NetworkError && e.timedOut && (typeof navigator === 'undefined' || navigator.onLine !== false);
}

export type Role = 'Officer' | 'Admin';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  role: Role;
  expiresAt: string;
}

/** How the client reads and updates the session without knowing where it is stored. */
export interface AuthHooks {
  getAccessToken(): Promise<string | null>;
  getRefreshToken(): Promise<string | null>;
  /** A refresh succeeded: persist the rotated pair. */
  onTokens(pair: TokenPair): Promise<void>;
  /**
   * The refresh token was refused, or a freshly refreshed token was: the session is over. Answers true instead if the
   * refused refresh token is no longer the stored one (renewed elsewhere), so that the newer one can be tried.
   */
  onExpired(): Promise<boolean | void> | boolean | void;
  /**
   * Runs a refresh when no other tab is refreshing, or skips it if one of them has just brought a newer access token.
   * Must always settle. Default: the refresh runs at once.
   */
  guardRefresh?(refresh: () => Promise<void>): Promise<void>;
}

/** Makes a request body when it is sent: called again for the retry after a refresh. */
export type BodyFactory = () => Promise<unknown>;

export interface RequestOptions {
  /** JSON body, or a BodyFactory (so a body that names a token reads it after any refresh). */
  body?: unknown;
  /** Send the bearer token and refresh on 401. Default true. */
  auth?: boolean;
}

export interface ApiClient {
  get<T>(path: string, opts?: RequestOptions): Promise<T>;
  post<T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>): Promise<T>;
  put<T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>): Promise<T>;
  /** An authenticated GET whose answer is a file: the bytes and the filename from Content-Disposition (null if absent). */
  getFile(path: string): Promise<{ blob: Blob; filename: string | null }>;
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** A login or refresh answer must be a whole token pair with a known role; otherwise BAD_RESPONSE. */
export function checkTokenPair(raw: unknown): TokenPair {
  const p = raw as Partial<TokenPair> | null | undefined;
  if (
    !p ||
    !nonEmpty(p.accessToken) ||
    !nonEmpty(p.refreshToken) ||
    (p.role !== 'Officer' && p.role !== 'Admin') ||
    !nonEmpty(p.expiresAt)
  ) {
    throw new ApiError(200, 'BAD_RESPONSE', 'The sign-in answer is not a token pair');
  }
  return { accessToken: p.accessToken, refreshToken: p.refreshToken, role: p.role, expiresAt: p.expiresAt };
}


/** Longest a request may take, answer body included, before it counts as a network failure. */
export const REQUEST_TIMEOUT_MS = 20_000;

export interface ClientOptions {
  /** API root; defaults to VITE_API_BASE_URL. Read when a request is sent, so a missing value fails there. */
  baseUrl?: string;
  /** Replaces the global fetch (tests). */
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Longest the body of a file answer (the CSV export) may take to arrive once its headers have; default BODY_TIMEOUT_MS. */
  bodyTimeoutMs?: number;
}

/** A file body can be large: it gets its own, longer limit after the headers have arrived. */
export const BODY_TIMEOUT_MS = 120_000;

/** A finished exchange: status plus the whole body, read inside the timeout. */
interface Answer {
  status: number;
  statusText: string;
  text: string;
  blob?: Blob;
  disposition?: string | null;
}

function toApiError(res: Answer): ApiError {
  let code = `HTTP_${res.status}`;
  let detail = res.statusText;
  try {
    if (res.text) {
      const problem = JSON.parse(res.text) as { code?: unknown; detail?: unknown; title?: unknown };
      if (typeof problem.code === 'string' && problem.code) code = problem.code;
      if (typeof problem.detail === 'string') detail = problem.detail;
      else if (typeof problem.title === 'string') detail = problem.title;
    }
  } catch {
    // not JSON: keep the fallbacks
  }
  return new ApiError(res.status, code, detail);
}

async function send(
  method: string,
  path: string,
  body: unknown,
  token: string | null,
  timeoutMs: number,
  options: ClientOptions,
  asFile = false,
): Promise<Answer> {
  const root = options.baseUrl ?? (import.meta.env.VITE_API_BASE_URL as string | undefined);
  if (!root) throw new Error('API base URL is not configured'); // before any network call
  const url = `${root.replace(/\/+$/, '')}${path}`;
  const doFetch = options.fetch ?? fetch;
  const headers: Record<string, string> = { Accept: asFile ? '*/*' : 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const controller = new AbortController();
  let timedOut = false;
  let bodyTimedOut = false;
  let bodyTimer: ReturnType<typeof setTimeout> | undefined;
  const bodyMs = options.bodyTimeoutMs ?? BODY_TIMEOUT_MS;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await doFetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (asFile && res.status >= 200 && res.status <= 299) {
      // The headers are here: the short timeout is over and the body gets its own.
      clearTimeout(timer);
      bodyTimer = setTimeout(() => {
        bodyTimedOut = true;
        controller.abort();
      }, bodyMs);
      return { status: res.status, statusText: res.statusText, text: '', blob: await res.blob(), disposition: res.headers.get('Content-Disposition') };
    }
    const text = await res.text();
    return { status: res.status, statusText: res.statusText, text };
  } catch (e) {
    // Not a NetworkError: the server did answer, so this is not "starting" or "offline".
    if (bodyTimedOut) throw new ApiError(200, 'BODY_TIMEOUT', `The file did not arrive within ${bodyMs} ms`);
    if (timedOut) throw new NetworkError(`Request timed out after ${timeoutMs} ms`, true);
    throw new NetworkError(e instanceof Error ? e.message : undefined);
  } finally {
    clearTimeout(timer);
    clearTimeout(bodyTimer);
  }
}

/** The filename of a Content-Disposition header (filename*=UTF-8'' wins over filename=), or null. */
export function filenameOf(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1]!.trim());
    } catch {
      // fall through to the plain form
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/.exec(header);
  const name = (plain?.[1] ?? plain?.[2])?.trim();
  return name ? name : null;
}

function parse<T>(res: Answer): T {
  if (res.status < 200 || res.status > 299) throw toApiError(res);
  if (res.status === 204 || !res.text) return undefined as T;
  try {
    return JSON.parse(res.text) as T;
  } catch {
    throw new ApiError(res.status, 'BAD_RESPONSE', 'The server answer is not valid JSON');
  }
}

export function createApiClient(hooks: AuthHooks, options: ClientOptions = {}): ApiClient {
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let refreshing: Promise<void> | null = null;

  /**
   * Refreshes with the stored token. `again`: if the token is refused but the hook finds that it has meanwhile been
   * renewed elsewhere, ask once more with the newer one.
   */
  async function renew(again: boolean): Promise<void> {
    const refreshToken = await hooks.getRefreshToken();
    if (!refreshToken) {
      await hooks.onExpired();
      throw new ApiError(401, 'UNAUTHORIZED', 'No refresh token');
    }
    // Contract section 1: a refresh whose answer never arrived may be sent again with the same token.
    // One retry; a second network failure propagates and the session stays as it is.
    const sendRefresh = () => send('POST', '/api/auth/refresh', { refreshToken }, null, timeoutMs, options);
    const res = await sendRefresh().catch((e: unknown) => {
      if (e instanceof NetworkError) return sendRefresh();
      throw e;
    });
    if (res.status === 401) {
      if ((await hooks.onExpired()) === true && again) return renew(false);
      throw toApiError(res);
    }
    // network errors and other statuses propagate; the session stays as it is
    await hooks.onTokens(checkTokenPair(parse<unknown>(res)));
  }

  /** One refresh at a time; callers that arrive meanwhile wait for the same one. */
  function refresh(): Promise<void> {
    const run = () => renew(true);
    refreshing ??= (hooks.guardRefresh ? hooks.guardRefresh(run) : run()).finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const auth = opts.auth ?? true;
    const body = async () => (typeof opts.body === 'function' ? await (opts.body as BodyFactory)() : opts.body);
    const token = auth ? await hooks.getAccessToken() : null;
    const res = await send(method, path, await body(), token, timeoutMs, options);
    if (res.status !== 401 || !auth) return parse<T>(res);

    await refresh();
    const retry = await send(method, path, await body(), await hooks.getAccessToken(), timeoutMs, options);
    // A token the server has just issued is refused too: the session is unusable, so end it as when
    // the refresh itself is refused (the app goes to sign-in instead of failing every call).
    if (retry.status === 401) await hooks.onExpired();
    return parse<T>(retry);
  }

  async function getFile(path: string): Promise<{ blob: Blob; filename: string | null }> {
    let res = await send('GET', path, undefined, await hooks.getAccessToken(), timeoutMs, options, true);
    if (res.status === 401) {
      await refresh();
      res = await send('GET', path, undefined, await hooks.getAccessToken(), timeoutMs, options, true);
      if (res.status === 401) await hooks.onExpired();
    }
    if (res.status < 200 || res.status > 299) throw toApiError(res);
    return { blob: res.blob ?? new Blob(), filename: filenameOf(res.disposition ?? null) };
  }

  return {
    getFile,
    get: (path, opts) => request('GET', path, opts),
    post: (path, body, opts) => request('POST', path, { ...opts, body }),
    put: (path, body, opts) => request('PUT', path, { ...opts, body }),
  };
}
