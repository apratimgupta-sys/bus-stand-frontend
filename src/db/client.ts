import Dexie, { type EntityTable } from 'dexie';
import { shiftOf } from '@/core/shift';
import type { Bus, Entry, FeeRow, KvRow, Officer, OutboxRow, Pass, Vehicle, VehicleType } from './schema';

export class BusStandDb extends Dexie {
  buses!: EntityTable<Bus, 'id'>;
  officers!: EntityTable<Officer, 'id'>;
  entries!: EntityTable<Entry, 'id'>;
  outbox!: EntityTable<OutboxRow, 'id'>;
  kv!: EntityTable<KvRow, 'key'>;
  vehicleTypes!: EntityTable<VehicleType, 'id'>;
  feeHistory!: EntityTable<FeeRow, 'id'>;
  vehicles!: EntityTable<Vehicle, 'id'>;
  passes!: EntityTable<Pass, 'id'>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      buses: 'id, &regKey',
      officers: 'id, &nameKey',
      entries: 'id, businessDate, busId, syncState',
      outbox: 'id, &seq, kind',
      kv: 'key',
    });
    // Vehicle Pass module. Entries gain `shift`, worked out from the device time like their business date.
    this.version(2)
      .stores({
        vehicleTypes: 'id',
        feeHistory: 'id, vehicleTypeId',
        vehicles: 'id, &regKey',
        passes: 'id, businessDate, vehicleId, syncState',
      })
      .upgrade((tx) =>
        tx
          .table<Entry, string>('entries')
          .toCollection()
          .modify((e) => {
            if (!e.shift) e.shift = shiftOf(new Date(e.deviceCreatedAt));
          }),
      );
  }
}

export function openDb(name = 'busstand'): BusStandDb {
  return new BusStandDb(name);
}
