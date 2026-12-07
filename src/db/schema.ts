export interface Bus {
  id: string;
  regNo: string;
  regKey: string;
  busType: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Officer {
  id: string;
  name: string;
  nameKey: string;
  isActive: boolean;
  createdAt: string;
}

export type SyncState = 'pending' | 'synced' | 'needsAdmin';

export interface Entry {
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
  syncState: SyncState;
  updatedAt: string;
}

export type OutboxKind = 'bus' | 'officer' | 'entryCreate' | 'entryUpdate' | 'entryVoid';

export interface OutboxRow {
  /** The id is the opId sent to the server. */
  id: string;
  kind: OutboxKind;
  payloadJson: string;
  createdAt: string;
  attempts: number;
  lastError: string | null;
  /** Strict send order: max(seq)+1 assigned inside the writing transaction. */
  seq: number;
}

export interface KvRow {
  key: string;
  value: string;
}
