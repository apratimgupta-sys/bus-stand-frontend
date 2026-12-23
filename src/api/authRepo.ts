import { checkTokenPair, createApiClient, type ApiClient, type ClientOptions, type Role, type TokenPair } from '@/api/apiClient';
import { hasRefreshLock, openHandover, withRefreshLock, type Handover } from '@/api/refreshLock';
import { newId } from '@/core/ids';
import type { BusStandDb } from '@/db/client';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import { runTx } from '@/db/runTx';
import { useSessionStore, type SessionState } from '@/state/session';

/** `kv` keys. The access token has none: it lives in memory only. */
export const REFRESH_TOKEN_KEY = 'busmis.refreshToken';
export const ROLE_KEY = 'busmis.role';
export const DEVICE_ID_KEY = 'deviceId';
/** New at every sign-in and sign-out, never at a refresh. Missing until the first of either on this version. */
export const SESSION_ID_KEY = 'busmis.sessionId';

const stateFor = (role: Role): SessionState => (role === 'Admin' ? 'admin' : 'officer');
const setState = (state: SessionState) => useSessionStore.setState({ state, ready: true });

export interface AuthRepo {
  /** API client that signs requests with the access token and refreshes on 401. */
  api: ApiClient;
  /** Reads the stored session at app start. Never touches the network. */
  restore(): Promise<void>;
  login(username: string, password: string): Promise<Role>;
  /** Signs out. Never deletes the outbox or any data; `pending` is how many outbox items stay. */
  logout(): Promise<{ pending: number }>;
  /** Stable id of this install, made on first use. */
  deviceId(): Promise<string>;
}

export interface AuthOptions extends ClientOptions {
  /** Longest wait for another tab's refresh; default REFRESH_LOCK_WAIT_MS. */
  lockWaitMs?: number;
}

export function createAuthRepo(db: BusStandDb, options: AuthOptions = {}): AuthRepo {
  const { lockWaitMs, ...clientOptions } = options;
  let accessToken: string | null = null; // memory only
  /** Raised by every sign-in and sign-out through this object: guards `accessToken`. The session id guards the rows. */
  let session = 0;
  /**
   * What the latest refresh started from. The client runs one refresh at a time. The id is stored, so a sign-in or
   * sign-out in another tab or in the service worker is seen too. The token itself is not compared when storing:
   * another tab renewing it must not look like a sign-out.
   */
  let attempt: { session: number; id: string | undefined; token: string | undefined } = { session: 0, id: undefined, token: undefined };

  /** Open while a refresh runs or waits for its turn. */
  let handover: Handover | null = null;

  const read = async (key: string) => (await db.kv.get(key))?.value;
  const rowsOf = (pair: TokenPair) => [
    { key: REFRESH_TOKEN_KEY, value: pair.refreshToken },
    { key: ROLE_KEY, value: pair.role },
  ];

  /** Token and session id are read together, so a refresh knows which session its token is from. */
  const startRefresh = () =>
    runTx(db, [db.kv], async () => {
      attempt = { session, id: await read(SESSION_ID_KEY), token: await read(REFRESH_TOKEN_KEY) };
      return attempt.token ?? null;
    });

  const stored = () => runTx(db, [db.kv], async () => ({ id: await read(SESSION_ID_KEY), token: await read(REFRESH_TOKEN_KEY) }));

  /**
   * One refresh at a time across tabs and the service worker. If another one has renewed the tokens of this same session
   * while this one waited, its access token is used and nothing is sent. Without Web Locks, just the refresh.
   */
  async function guardRefresh(refresh: () => Promise<void>): Promise<void> {
    if (!hasRefreshLock()) return refresh();
    const from = session;
    const channel = (handover = openHandover()); // before the read: a renewal after it cannot be missed
    try {
      const before = await stored();
      await withRefreshLock(async (locked) => {
        if (locked) {
          const now = await stored();
          if (now.token && now.id === before.id && now.token !== before.token) {
            const access = await channel.take(now.token);
            // `attempt` stays: should this token be refused, that ends nothing, and the next call refreshes.
            if (access && session === from) {
              accessToken = access;
              return;
            }
          }
        }
        await refresh(); // reads the stored tokens again, so it never sends a token that has been replaced
      }, lockWaitMs);
    } finally {
      handover = null;
      channel.close();
    }
  }

  /** Stores a refreshed pair, unless anything has signed out or in since the refresh started. */
  async function saveRefreshed(pair: TokenPair): Promise<void> {
    const from = attempt;
    const saved = await runTx(db, [db.kv], async () => {
      if ((await read(SESSION_ID_KEY)) !== from.id) return false;
      await db.kv.bulkPut(rowsOf(pair));
      return true;
    });
    // A pair that is not stored is nobody's: revoke it. A stored one is read, and revoked, by a later sign-out.
    if (!saved) return revokeInBackground(pair.refreshToken, pair.accessToken);
    attempt = { ...from, token: pair.refreshToken };
    handover?.give({ refreshToken: pair.refreshToken, accessToken: pair.accessToken });
    if (session === from.session) accessToken = pair.accessToken;
  }

  /**
   * A refusal ends only the session it was asked in, and only while the refused token is still the stored one.
   * True: the token has been renewed elsewhere, so the newer one is worth a try.
   */
  async function expire(): Promise<boolean> {
    const from = attempt;
    const found = await runTx(db, [db.kv], async () => {
      if ((await read(SESSION_ID_KEY)) !== from.id) return 'over';
      const token = await read(REFRESH_TOKEN_KEY);
      // No token in the same session: it was ended as expired elsewhere, and this side has to show that too.
      if (token && token !== from.token) return 'renewed';
      await db.kv.bulkDelete([REFRESH_TOKEN_KEY, ROLE_KEY]);
      return 'ended';
    });
    if (found !== 'ended') return found === 'renewed';
    if (session !== from.session) return false;
    accessToken = null;
    // Signed out meanwhile (a sync in flight during sign-out): no expired notice. Local entries and the outbox stay.
    const s = useSessionStore.getState();
    if (!(s.ready && s.state === 'signedOut')) setState('expired');
    return false;
  }

  const api = createApiClient(
    {
      getAccessToken: async () => accessToken,
      getRefreshToken: startRefresh,
      onTokens: saveRefreshed,
      onExpired: expire,
      guardRefresh,
    },
    clientOptions,
  );

  async function deviceId(): Promise<string> {
    // One transaction, so two callers cannot each make an id.
    return runTx(db, [db.kv], async () => {
      const row = await db.kv.get(DEVICE_ID_KEY);
      if (row) return row.value;
      const id = newId();
      await db.kv.put({ key: DEVICE_ID_KEY, value: id });
      return id;
    });
  }

  /**
   * Fire and forget: errors are swallowed (signing out works offline; the token then simply expires).
   * Uses its own client, since the stored tokens are already gone. If the access token has expired the
   * client refreshes and the retry revokes the token the refresh issued, as before.
   */
  function revokeInBackground(refreshToken: string, access: string | null): void {
    let current = refreshToken;
    let bearer = access;
    const client = createApiClient(
      {
        getAccessToken: async () => bearer,
        getRefreshToken: async () => current,
        onTokens: async (p) => {
          bearer = p.accessToken;
          current = p.refreshToken;
        },
        onExpired: () => {},
      },
      clientOptions,
    );
    void client.post('/api/auth/logout', async () => ({ refreshToken: current })).catch(() => {});
  }

  return {
    api,
    deviceId,

    async restore() {
      const [token, r] = await Promise.all([read(REFRESH_TOKEN_KEY), read(ROLE_KEY)]);
      setState(token && (r === 'Officer' || r === 'Admin') ? stateFor(r) : 'signedOut');
    },

    async login(username, password) {
      const pair = checkTokenPair(
        await api.post<unknown>('/api/auth/login', { username, password, deviceId: await deviceId() }, { auth: false }),
      );
      await runTx(db, [db.kv], () => db.kv.bulkPut([...rowsOf(pair), { key: SESSION_ID_KEY, value: newId() }]));
      session++;
      accessToken = pair.accessToken;
      setState(stateFor(pair.role));
      return pair.role;
    },

    async logout() {
      session++; // first: a refresh being stored now must not set `accessToken` (its pair is read and revoked here)
      // In one transaction, so that no refresh can start between reading the token and ending the session.
      const refreshToken = await runTx(db, [db.kv], async () => {
        const token = await read(REFRESH_TOKEN_KEY);
        // The next person to sign in picks their own name. Expiry does not do this: the same person signs in again.
        await db.kv.bulkDelete([REFRESH_TOKEN_KEY, ROLE_KEY, DUTY_OFFICER_KEY]);
        await db.kv.put({ key: SESSION_ID_KEY, value: newId() });
        return token;
      });
      const access = accessToken;
      accessToken = null;
      setState('signedOut');
      // Revoke on the server in the background: a slow or sleeping API must not hold up signing out.
      if (refreshToken) revokeInBackground(refreshToken, access);
      return { pending: await db.outbox.count() };
    },
  };
}
