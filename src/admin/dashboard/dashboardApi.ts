import type { ApiClient } from '@/api/apiClient';
import { run, type AdminResult } from '@/repos/adminRepo';
import type { RangePreset } from './ranges';

export type DashboardShift = 'morning' | 'evening';

/** The dashboard filter. `range` is the preset, or 'custom' when `from`/`to` were picked. All dates are IST business dates. */
export interface DashboardFilter {
  range: RangePreset | 'custom';
  from: string;
  to: string;
  /** Vehicle type ids; empty = all. */
  types: string[];
  shift: DashboardShift | null;
  /** Officer ids; empty = all. */
  officers: string[];
}

/** Money is integer paise. See backend Admin/DashboardDtos.cs. */
export interface DashboardKpis {
  collectionPaise: number;
  passes: number;
  depositedPaise: number;
  expectedPaise: number;
  differencePaise: number;
  shiftsNotDeposited: number;
  voids: number;
  feeDiffers: number;
  ticketsPaise: number;
}

export interface DashboardResponse {
  from: string;
  to: string;
  bucket: 'day' | 'week' | 'month';
  /** Null when the range starts on 2020-01-01. */
  previous: { from: string; to: string } | null;
  ticketsIncluded: boolean;
  kpis: DashboardKpis;
  previousKpis: DashboardKpis;
  series: { start: string; collectionPaise: number; passes: number }[];
  byType: { vehicleTypeId: string; name: string; passes: number; collectionPaise: number }[];
  /** 24 entries, hour 0-23 IST. */
  byHour: { hour: number; passes: number; collectionPaise: number }[];
  byOfficer: { officerId: string; name: string; passes: number; collectionPaise: number }[];
  /** `depositedPaise` and `differencePaise` are null when the shift has no deposit. */
  deposits: { date: string; shift: DashboardShift; expectedPaise: number; depositedPaise: number | null; differencePaise: number | null }[];
  /** `time` is HH:mm IST; `kind` is 'void' or 'feeDiffers'. */
  issues: { passId: string; date: string; time: string; regNo: string | null; type: string; kind: 'void' | 'feeDiffers'; feePaise: number; officer: string }[];
}

/** The API's query string for a filter (the URL uses `type`/`officer`; the API says `vehicleTypeId`/`officerId`). */
export function filterQuery(f: DashboardFilter): string {
  const p = new URLSearchParams({ from: f.from, to: f.to });
  for (const t of f.types) p.append('vehicleTypeId', t);
  if (f.shift) p.set('shift', f.shift);
  for (const o of f.officers) p.append('officerId', o);
  return p.toString();
}

export const dashboardPath = (f: DashboardFilter) => `/api/admin/dashboard?${filterQuery(f)}`;

/** Path of the CSV export for a filter. The access token is sent as a header, never in this URL. */
export const exportUrl = (f: DashboardFilter) => `/api/admin/passes/export?${filterQuery(f)}`;

/** Starts a browser download of a blob: object URL, anchor click, then a delayed revoke (Safari and some Firefox versions cancel a download whose URL is revoked at once). */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export function createDashboardApi(api: ApiClient) {
  return {
    summary: (f: DashboardFilter): Promise<AdminResult<DashboardResponse>> => run(() => api.get<DashboardResponse>(dashboardPath(f))),

    /** Fetches the CSV with the signed-in session and saves it; resolves with the filename used. */
    exportCsv: (f: DashboardFilter): Promise<AdminResult<{ filename: string }>> =>
      run(async () => {
        const { blob, filename } = await api.getFile(exportUrl(f));
        const name = filename ?? `passes_${f.from}_${f.to}.csv`;
        saveBlob(blob, name);
        return { filename: name };
      }),
  };
}

export type DashboardApi = ReturnType<typeof createDashboardApi>;
