import { ApiError, NetworkError, isServerStarting, type ApiClient } from '@/api/apiClient';
import { addDays } from '@/core/businessDate';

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

/** A pass as the admin API returns it (PassDto, sync contract 7.2). */
export interface AdminPass {
  id: string;
  vehicleId: string;
  regNoSnapshot: string;
  vehicleTypeId: string;
  vehicleTypeNameSnapshot: string;
  feePaise: number;
  feeDiffers: boolean;
  officerId: string;
  officerNameSnapshot: string;
  businessDate: string;
  shift: 'morning' | 'evening';
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  updatedAt: string;
}

export interface AdminPassTotals {
  count: number;
  feePaise: number;
  byType: { vehicleTypeId: string; vehicleTypeName: string; count: number; feePaise: number }[];
  byShift: { shift: 'morning' | 'evening'; count: number; feePaise: number }[];
}

export interface PassDayRecord {
  date: string;
  passes: AdminPass[];
  totals: AdminPassTotals;
}

export interface PassChanges {
  vehicleTypeId?: string;
  regNo?: string;
  feePaise?: number;
}

export interface AdminVehicle {
  id: string;
  regNo: string;
  vehicleTypeId: string;
  isActive: boolean;
}

/** A vehicle as the passes of the last days show it (the API has no vehicle list). */
export interface SeenVehicle {
  id: string;
  regNo: string;
  vehicleTypeId: string;
  vehicleTypeName: string;
}

/** How many days back (today included) the Vehicles tab looks for vehicles. */
export const VEHICLE_DAYS = 7;

export interface Deposit {
  id: string;
  date: string;
  shift: 'morning' | 'evening';
  amountPaise: number;
  expectedAtRecordingPaise: number;
  note: string | null;
  recordedAt: string;
  updatedAt: string;
}

export interface ShiftRow {
  shift: 'morning' | 'evening';
  ticketsPaise: number;
  passesPaise: number;
  expectedPaise: number;
  deposit: Deposit | null;
  /** Deposit minus expected (negative = shortfall); null without a deposit. */
  differencePaise: number | null;
  /** Expected now minus expected when the deposit was recorded; null without a deposit. */
  changedSinceDepositPaise: number | null;
}

export interface ShiftSummaryView {
  date: string;
  shifts: ShiftRow[];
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

export async function run<T>(call: () => Promise<T>): Promise<AdminResult<T>> {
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

    /** Every pass of a business date, voided included; `feeDiffersOnly` filters the list (the totals stay the day's). */
    passDay: (date: string, feeDiffersOnly = false) =>
      run(() => api.get<PassDayRecord>(`${admin}/passes${q({ date, feeDiffers: feeDiffersOnly ? 'true' : undefined })}`)),

    /**
     * The vehicles that had a pass on any of the last VEHICLE_DAYS days (today included), by registration. The
     * server has no vehicle list for the admin; registration and type are those of the vehicle's latest pass.
     */
    recentVehicles: (today: string) =>
      run(async () => {
        const days = await Promise.all(Array.from({ length: VEHICLE_DAYS }, (_, i) => api.get<PassDayRecord>(`${admin}/passes${q({ date: addDays(today, -i) })}`)));
        const latest = new Map<string, AdminPass>();
        for (const pass of days.flatMap((d) => d.passes)) {
          const seen = latest.get(pass.vehicleId);
          if (!seen || Date.parse(pass.deviceCreatedAt) > Date.parse(seen.deviceCreatedAt)) latest.set(pass.vehicleId, pass);
        }
        return [...latest.values()]
          .map<SeenVehicle>((p) => ({ id: p.vehicleId, regNo: p.regNoSnapshot, vehicleTypeId: p.vehicleTypeId, vehicleTypeName: p.vehicleTypeNameSnapshot }))
          .sort((a, b) => a.regNo.localeCompare(b.regNo));
      }),

    /** `updatedAt` is the pass's last one: the server answers 409 when it has moved on. */
    editPass: (id: string, changes: PassChanges, reason: string, updatedAt: string) =>
      run(() => api.put<AdminPass>(`${admin}/passes/${id}`, { ...changes, reason, updatedAt })),

    voidPass: (id: string, reason: string, updatedAt: string) =>
      run(() => api.post<AdminPass>(`${admin}/passes/${id}/void`, { reason, updatedAt })),

    passHistory: (passId: string) => run(() => api.get<AuditRow[]>(`${admin}/passes/${passId}/audit`)),

    updateVehicle: (id: string, changes: { regNo?: string; vehicleTypeId?: string }) =>
      run(() => api.put<AdminVehicle>(`${admin}/vehicles/${id}`, changes)),

    shifts: (date: string) => run(() => api.get<ShiftSummaryView>(`${admin}/shifts${q({ date })}`)),

    recordDeposit: (input: { date: string; shift: 'morning' | 'evening'; amountPaise: number; note?: string }) =>
      run(() => api.post<Deposit>(`${admin}/deposits`, input)),

    correctDeposit: (id: string, input: { amountPaise: number; note?: string; reason: string }) =>
      run(() => api.put<Deposit>(`${admin}/deposits/${id}`, input)),

    changeCounterPassword: (newPassword: string) => run(() => api.put<void>(`${admin}/officer-password`, { newPassword })),
  };
}

export type AdminRepo = ReturnType<typeof createAdminRepo>;
