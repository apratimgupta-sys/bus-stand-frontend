import { ApiError, NetworkError, isServerStarting, type ApiClient } from '@/api/apiClient';

/** An entry as the admin API returns it. */
export interface AdminEntry {
  id: string;
  busId: string;
  officerId: string;
  regNoSnapshot: string;
  busTypeSnapshot: number;
  officerNameSnapshot: string;
  tickets: number;
  amountPaise: number;
  businessDate: string;
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  clockSuspect: boolean;
  serverReceivedAt: string;
  updatedAt: string;
}

export interface DayTotals {
  entryCount: number;
  tickets: number;
  amountPaise: number;
}

export interface DayRecord {
  date: string;
  entries: AdminEntry[];
  totals: DayTotals;
}

export interface AdminBus {
  id: string;
  regNo: string;
  busType: number;
  isActive: boolean;
}

export interface AdminOfficer {
  id: string;
  name: string;
  isActive: boolean;
}

export interface AuditRow {
  id: number;
  entity: string;
  entityId: string;
  action: string;
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  reason: string | null;
  actorRole: string;
  officerName: string | null;
  deviceId: string | null;
  at: string;
}

export interface RejectedItem {
  id: number;
  itemId: string;
  kind: string;
  op: string;
  code: string;
  deviceId: string;
  payload: Record<string, unknown>;
  at: string;
}

export interface EntryChanges {
  busId?: string;
  tickets?: number;
  amountPaise?: number;
}

/** Why an admin call did not give a value. `starting`: no answer in time while online (a sleeping server). */
export type AdminFailure = 'offline' | 'starting' | 'validation' | 'notFound' | 'conflict' | 'other';

export type AdminResult<T> = { ok: true; value: T } | { ok: false; failure: AdminFailure };

function failureOf(e: unknown): AdminFailure {
  if (isServerStarting(e)) return 'starting';
  if (e instanceof NetworkError) return 'offline';
  if (e instanceof ApiError) {
    if (e.status === 404) return 'notFound';
    if (e.status === 409) return 'conflict';
    if (e.status === 400) return 'validation';
  }
  return 'other';
}

async function run<T>(call: () => Promise<T>): Promise<AdminResult<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (e) {
    return { ok: false, failure: failureOf(e) };
  }
}

/** "?a=1&b=2" from the params that are set, or "". */
const q = (params: Record<string, string | undefined>): string => {
  const parts = Object.entries(params)
    .filter((kv): kv is [string, string] => kv[1] !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

/** Admin REST calls. Online only: nothing is stored on this device and nothing is queued. */
export function createAdminRepo(api: ApiClient) {
  const admin = '/api/admin';
  return {
    dayRecord: (date: string) => run(() => api.get<DayRecord>(`${admin}/entries${q({ date })}`)),

    editEntry: (id: string, changes: EntryChanges, reason: string) =>
      run(() => api.put<AdminEntry>(`${admin}/entries/${id}`, { ...changes, reason })),

    voidEntry: (id: string, reason: string) => run(() => api.post<AdminEntry>(`${admin}/entries/${id}/void`, { reason })),

    entryHistory: (entryId: string) => run(() => api.get<AuditRow[]>(`${admin}/audit${q({ entity: 'Entry', entityId: entryId })}`)),

    /** Whole IST days: both ends are YYYY-MM-DD dates. Leave both out for everything the server keeps. */
    rejectedItems: (range?: { from: string; to: string }) =>
      run(() => api.get<RejectedItem[]>(`${admin}/rejected-items${q({ from: range?.from, to: range?.to })}`)),

    buses: () => run(() => api.get<AdminBus[]>(`${admin}/buses`)),

    updateBus: (id: string, changes: { regNo?: string; busType?: number; isActive?: boolean }) =>
      run(() => api.put<AdminBus>(`${admin}/buses/${id}`, changes)),

    officers: () => run(() => api.get<AdminOfficer[]>(`${admin}/officers`)),

    updateOfficer: (id: string, changes: { name?: string; isActive?: boolean }) =>
      run(() => api.put<AdminOfficer>(`${admin}/officers/${id}`, changes)),

    changeCounterPassword: (newPassword: string) => run(() => api.put<void>(`${admin}/officer-password`, { newPassword })),
  };
}

export type AdminRepo = ReturnType<typeof createAdminRepo>;
