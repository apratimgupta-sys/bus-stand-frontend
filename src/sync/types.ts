// Wire shapes of POST /api/sync/push and GET /api/sync/pull (backend/docs/sync-contract.md), and the
// outcome of one sync run.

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
}

export interface PushRequest {
  deviceId: string;
  officers: object[];
  buses: object[];
  entries: object[];
}

export interface PushResult {
  id: string;
  status: PushStatus;
  canonicalId?: string | null;
  code?: string | null;
  /** Present on a rejected update or void: the server's current entry. */
  entry?: ServerEntry | null;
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

export interface PullResponse {
  serverTime: string;
  /** Today in IST by the server's clock. */
  businessDate: string;
  buses: PullBus[];
  /** Active officers only. */
  officers: PullOfficer[];
  /** Every entry of today and yesterday (IST), voided included. */
  entries: ServerEntry[];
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
  /** Bus or officer ids rewritten to the server's canonical id. */
  merged: number;
  /** Outbox items the server refused for good. */
  rejected: number;
  /** Entries in the applied pull. */
  pulled: number;
  /** Why the run did not finish: an API code, NETWORK, TIMEOUT (no answer in time: a sleeping server), BAD_RESPONSE, EXPIRED, SIGNED_OUT or LOCAL. */
  errorCode?: string;
}
