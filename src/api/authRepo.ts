import { checkTokenPair, createApiClient, type ApiClient, type ClientOptions, type Role, type TokenPair } from '@/api/apiClient';
import { newId } from '@/core/ids';
import type { BusStandDb } from '@/db/client';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import { runTx } from '@/db/runTx';
import { useSessionStore, type SessionState } from '@/state/session';

/** `kv` keys. The access token has none: it lives in memory only. */
export const REFRESH_TOKEN_KEY = 'busmis.refreshToken';
export const ROLE_KEY = 'busmis.role';
export const DEVICE_ID_KEY = 'deviceId';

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

export function createAuthRepo(db: BusStandDb, clientOptions: ClientOptions = {}): AuthRepo {
  let accessToken: string | null = null; // memory only

  const getRefresh = async () => (await db.kv.get(REFRESH_TOKEN_KEY))?.value ?? null;

  async function clearTokens(): Promise<void> {
    accessToken = null;
    await db.kv.bulkDelete([REFRESH_TOKEN_KEY, ROLE_KEY]);
  }

  async function saveTokens(pair: TokenPair): Promise<void> {
    accessToken = pair.accessToken;
    await db.kv.bulkPut([
      { key: REFRESH_TOKEN_KEY, value: pair.refreshToken },
      { key: ROLE_KEY, value: pair.role },
    ]);
  }

  const api = createApiClient(
    {
      getAccessToken: async () => accessToken,
      getRefreshToken: getRefresh,
      onTokens: saveTokens,
      onExpired: async () => {
        // Signed out meanwhile (a sync in flight during logout): nothing to end, no expired notice.
        const s = useSessionStore.getState();
        if (s.ready && s.state === 'signedOut') return;
        // The tokens are dead, but local entries and the outbox stay untouched.
        await clearTokens();
        setState('expired');
      },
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
      const [token, role] = await Promise.all([getRefresh(), db.kv.get(ROLE_KEY)]);
      const r = role?.value;
      setState(token && (r === 'Officer' || r === 'Admin') ? stateFor(r) : 'signedOut');
    },

    async login(username, password) {
      const pair = checkTokenPair(
        await api.post<unknown>('/api/auth/login', { username, password, deviceId: await deviceId() }, { auth: false }),
      );
      await saveTokens(pair);
      setState(stateFor(pair.role));
      return pair.role;
    },

    async logout() {
      const refreshToken = await getRefresh();
      const access = accessToken;
      await clearTokens();
      // The next person to sign in picks their own name. Expiry does not do this: the same person signs in again.
      await db.kv.delete(DUTY_OFFICER_KEY);
      setState('signedOut');
      // Revoke on the server in the background: a slow or sleeping API must not hold up signing out.
      if (refreshToken) revokeInBackground(refreshToken, access);
      return { pending: await db.outbox.count() };
    },
  };
}
