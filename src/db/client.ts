import Dexie, { type EntityTable } from 'dexie';
import type { Bus, Entry, KvRow, Officer, OutboxRow } from './schema';

export class BusStandDb extends Dexie {
  buses!: EntityTable<Bus, 'id'>;
  officers!: EntityTable<Officer, 'id'>;
  entries!: EntityTable<Entry, 'id'>;
  outbox!: EntityTable<OutboxRow, 'id'>;
  kv!: EntityTable<KvRow, 'key'>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      buses: 'id, &regKey',
      officers: 'id, &nameKey',
      entries: 'id, businessDate, busId, syncState',
      outbox: 'id, &seq, kind',
      kv: 'key',
    });
  }
}

export function openDb(name = 'busstand'): BusStandDb {
  return new BusStandDb(name);
}
