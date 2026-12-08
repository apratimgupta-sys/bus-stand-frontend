import Dexie, { type EntityTable } from 'dexie';
import { shiftOf } from '@/core/shift';
import type { Bus, Entry, FeeRow, KvRow, Officer, OutboxRow, Pass, Vehicle, VehicleType } from './schema';

/** Reloads the page. A service worker's `location` has no `reload`: there the connection is only closed, and the next sync opens a fresh one. */
function reloadPage(): void {
  if (typeof location !== 'undefined' && typeof location.reload === 'function') location.reload();
}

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

  /**
   * `onStale` runs when another tab upgrades the database under this one. The default reloads the
   * page, so it comes back on the new code (the old code would otherwise keep writing records the
   * new schema expects more of, e.g. entries without `shift`).
   */
  constructor(name: string, onStale: () => void = reloadPage) {
    super(name);
    this.on('versionchange', (ev) => {
      this.close({ disableAutoOpen: true }); // no more reads or writes from this tab's old code
      if (ev.newVersion !== null && ev.newVersion > ev.oldVersion) onStale(); // an upgrade, not a delete
      return false; // replaces Dexie's own handler, which would let the old code reopen the database
    });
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

export function openDb(name = 'busstand', onStale?: () => void): BusStandDb {
  return new BusStandDb(name, onStale);
}
