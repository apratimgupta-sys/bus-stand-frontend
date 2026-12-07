import { BusType } from '@/core/busType';
import { ValidationError } from '@/core/errors';
import { newId } from '@/core/ids';
import { regKey } from '@/core/keys';
import { MAX_REG_NO } from '@/core/limits';
import type { BusStandDb } from '@/db/client';
import { runTx } from '@/db/runTx';
import type { Bus } from '@/db/schema';
import { enqueue } from './outboxWrite';
import { checkText } from './validate';

export function createBusRepo(db: BusStandDb, now: () => Date = () => new Date()) {
  return {
    /** Adds a bus, or returns the one already on the device with the same key (active or not). */
    async add(regNo: string, busType: BusType): Promise<Bus> {
      const typed = checkText('regNo', regNo, MAX_REG_NO);
      const key = regKey(typed);
      if (key.length === 0) throw new ValidationError('regNo');
      if (busType !== BusType.Intrastate && busType !== BusType.Interstate) throw new ValidationError('busType');

      return runTx(db, [db.buses, db.outbox], async (tx) => {
        const existing = await db.buses.where('regKey').equals(key).first();
        if (existing) return existing;
        const at = now().toISOString();
        const bus: Bus = {
          id: newId(),
          regNo: typed,
          regKey: key,
          busType,
          isActive: true,
          createdAt: at,
          updatedAt: at,
        };
        await db.buses.add(bus);
        await enqueue(tx, 'bus', { id: bus.id, regNo: bus.regNo, busType: bus.busType, createdAt: at }, now);
        return bus;
      });
    },

    /** The bus with this registration key (any spelling of the number), active or not. */
    async findByReg(regNo: string): Promise<Bus | null> {
      const key = regKey(regNo);
      if (key.length === 0) return null;
      return (await db.buses.where('regKey').equals(key).first()) ?? null;
    },

    /** Active buses whose registration contains the query, ignoring case and punctuation. */
    async search(query: string): Promise<Bus[]> {
      const key = regKey(query);
      const rows = await db.buses.orderBy('regKey').toArray();
      return rows.filter((b) => b.isActive && b.regKey.includes(key));
    },
  };
}
