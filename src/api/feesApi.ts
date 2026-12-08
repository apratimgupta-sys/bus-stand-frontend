import type { ApiClient } from '@/api/apiClient';
import { run } from '@/repos/adminRepo';

export interface FeeType {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

/** One fee-history row as the server sends it (FeeRowDto). */
export interface FeeHistoryRow {
  id: string;
  vehicleTypeId: string;
  feePaise: number;
  effectiveFrom: string;
  changedByRole: string;
  officerName: string | null;
  reason: string | null;
  createdAt: string;
}

export interface FeeList {
  types: FeeType[];
  history: FeeHistoryRow[];
}

export interface CreatedType extends FeeType {
  fee: FeeHistoryRow;
}

/**
 * Fee list calls (both roles, online only). `officerId` is the officer on duty and is sent only by the
 * counter login: the server needs it to say who changed the fee. The admin sends none.
 */
export function createFeesApi(api: ApiClient) {
  return {
    list: () => run(() => api.get<FeeList>('/api/fees')),

    changeFee: (input: { vehicleTypeId: string; feePaise: number; effectiveFrom: string; reason?: string; officerId?: string }) =>
      run(() => api.post<FeeHistoryRow>('/api/fees/changes', input)),

    createType: (input: { name: string; feePaise: number; officerId?: string }) =>
      run(() => api.post<CreatedType>('/api/vehicle-types', input)),

    setActive: (id: string, isActive: boolean, officerId?: string) =>
      run(() => api.put<FeeType>(`/api/vehicle-types/${id}/active`, { isActive, ...(officerId ? { officerId } : {}) })),
  };
}

export type FeesApi = ReturnType<typeof createFeesApi>;
