import type { Shift } from '@/core/shift';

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
  /** From the same instant as businessDate (device time; the server's copy wins after a pull). */
  shift: Shift;
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  syncState: SyncState;
  updatedAt: string;
}

/** A vehicle type of the fee list (server-owned; filled by pull). */
export interface VehicleType {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

/** One row of the fee history (server-owned; filled by pull; never edited). */
export interface FeeRow {
  id: string;
  vehicleTypeId: string;
  feePaise: number;
  /** YYYY-MM-DD business date the fee starts on. */
  effectiveFrom: string;
  /** 'System' | 'Admin' | 'Officer' as the server sends it. */
  changedByRole: string;
  officerName: string | null;
  reason: string | null;
  /** UTC instant of the change, normalised (YYYY-MM-DDTHH:mm:ss.sssZ). */
  createdAt: string;
}

/** A vehicle of the Vehicle Pass module (a list separate from buses). */
export interface Vehicle {
  id: string;
  regNo: string;
  regKey: string;
  vehicleTypeId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One vehicle passing the barrier, with the type and fee charged frozen at creation. */
export interface Pass {
  id: string;
  /** Null for a pass saved without a registration (and then so is `regNoSnapshot`). */
  vehicleId: string | null;
  regNoSnapshot: string | null;
  vehicleTypeId: string;
  vehicleTypeNameSnapshot: string;
  feePaise: number;
  /** Set by the server (fee not the fee list's for the date); false until it says otherwise. */
  feeDiffers: boolean;
  officerId: string;
  officerNameSnapshot: string;
  businessDate: string;
  shift: Shift;
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  syncState: SyncState;
  updatedAt: string;
}

export type OutboxKind =
  | 'bus'
  | 'officer'
  | 'entryCreate'
  | 'entryUpdate'
  | 'entryVoid'
  | 'vehicle'
  | 'vehicleType'
  | 'passCreate'
  | 'passUpdate'
  | 'passVoid';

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
