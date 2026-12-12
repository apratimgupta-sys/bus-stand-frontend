// Wire shapes of POST /api/sync/push and GET /api/sync/pull (backend/docs/sync-contract.md), and the
// outcome of one sync run.

import type { Shift } from '@/core/shift';

export type PushStatus = 'accepted' | 'duplicate' | 'merged' | 'rejected';

/** The server's copy of an entry (EntryDto). */
export interface ServerEntry {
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
  /** v2: present in the pull only (not on the `entry` of a push result). */
  shift?: Shift;
}

/** The server's copy of a vehicle pass (PassDto, contract 7.1). */
export interface ServerPass {
  id: string;
  /** Null for a pass saved without a registration. */
  vehicleId: string | null;
  regNoSnapshot: string | null;
  vehicleTypeId: string;
  vehicleTypeNameSnapshot: string;
  feePaise: number;
  feeDiffers: boolean;
  officerId: string;
  officerNameSnapshot: string;
  businessDate: string;
  shift: Shift;
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  updatedAt: string;
}

export interface PushRequest {
  deviceId: string;
  officers: object[];
  buses: object[];
  entries: object[];
  /** v2; sent only when there are vehicle items, so a v1-only push is exactly the v1 body. */
  vehicles?: object[];
  /** v2; sent only when there are pass items. */
  passes?: object[];
}

export interface PushResult {
  id: string;
  status: PushStatus;
  canonicalId?: string | null;
  code?: string | null;
  /** Present on a rejected update or void: the server's current entry. */
  entry?: ServerEntry | null;
  /** v2: present on a rejected pass update or void: the server's current pass. */
  pass?: ServerPass | null;
}

export interface PushResponse {
  results: PushResult[];
}

export interface PullBus {
  id: string;
  regNo: string;
  busType: number;
  isActive: boolean;
}

export interface PullOfficer {
  id: string;
  name: string;
}

export interface PullVehicleType {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export interface PullFeeRow {
  id: string;
  vehicleTypeId: string;
  feePaise: number;
  effectiveFrom: string;
  changedByRole: string;
  officerName: string | null;
  reason: string | null;
  createdAt: string;
}

export interface PullVehicle {
  id: string;
  regNo: string;
  vehicleTypeId: string;
  isActive: boolean;
}

export interface PullResponse {
  serverTime: string;
  /** Today in IST by the server's clock. */
  businessDate: string;
  buses: PullBus[];
  /** Active officers only. */
  officers: PullOfficer[];
  /** Every entry of today and yesterday (IST), voided included. */
  entries: ServerEntry[];
  // v2 (contract 7.2). Absent from an older server: the local copy is then left as it is.
  /** Every type, deactivated included. */
  vehicleTypes?: PullVehicleType[];
  /** Every fee row, future ones included. */
  feeHistory?: PullFeeRow[];
  /** Active vehicles only. */
  vehicles?: PullVehicle[];
  /** Every pass of today and yesterday (IST), voided included. */
  passes?: ServerPass[];
}

/**
 * How a run ended.
 * - `done`: the outbox was drained and the pull applied.
 * - `offline`: no connection, nothing was attempted.
 * - `retry`: a transient failure (network, timeout, 429, 5xx, malformed answer); try again after a back-off.
 * - `blocked`: the server refused the request itself (a client bug, or the wrong role); do not retry on
 *   your own, only on the next app start or a manual nudge.
 * - `stopped`: no officer session (expired or signed out); nothing more until the user signs in again.
 */
export type SyncOutcomeKind = 'done' | 'offline' | 'retry' | 'blocked' | 'stopped';

export interface SyncOutcome {
  kind: SyncOutcomeKind;
  /** Outbox items the server took (accepted, duplicate or merged). */
  pushed: number;
  /** Bus, officer or vehicle ids rewritten to the server's canonical id. */
  merged: number;
  /** Outbox items the server refused for good. */
  rejected: number;
  /** Entries in the applied pull (passes are not counted). */
  pulled: number;
  /** Why the run did not finish: an API code, NETWORK, TIMEOUT (no answer in time: a sleeping server), BAD_RESPONSE, EXPIRED, SIGNED_OUT or LOCAL. */
  errorCode?: string;
}
