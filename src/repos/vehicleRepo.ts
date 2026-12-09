import { ValidationError } from '@/core/errors';
import { newId } from '@/core/ids';
import { regKey } from '@/core/keys';
import { MAX_REG_NO } from '@/core/limits';
import { checkReg } from '@/core/regNo';
import type { BusStandDb } from '@/db/client';
import { runTx } from '@/db/runTx';
import type { Vehicle } from '@/db/schema';
import { canonicalId } from './canonical';
import { enqueue } from './outboxWrite';
import { checkText } from './validate';

/**
 * Keys a number may have been saved under: the typed key, the canonical (zero-padded) key, and for
 * state, BH and vintage numbers every padding of the serial in between, since rows saved before the
 * format check keep the spelling they were typed in. Most likely first.
 */
export function keyVariants(input: string): string[] {
  const check = checkReg(input);
  if (check.key.length === 0) return [];
  const out = [check.canonical, check.key];
  if (check.format === 'state' || check.format === 'bh' || check.format === 'vintage') {
    const m =
      check.format === 'bh'
        ? /^(\d{2}BH)(\d{4})([A-Z]{1,2})$/.exec(check.canonical)
        : /^(.*?)(\d{4})()$/.exec(check.canonical);
    if (m) {
      const serial = String(Number(m[2]));
      for (let len = serial.length; len <= 4; len++) out.push(`${m[1]}${serial.padStart(len, '0')}${m[3]}`);
    }
  }
  return [...new Set(out)];
}

/** The vehicle (active or not) saved under any spelling of this number, or null. */
export async function findVehicleByInput(db: BusStandDb, input: string): Promise<Vehicle | null> {
  for (const key of keyVariants(input)) {
    const hit = await db.vehicles.where('regKey').equals(key).first();
    if (hit) return hit;
  }
  return null;
}

export interface NewVehicle {
  regNo: string;
  vehicleTypeId: string;
}

/** The Vehicle Pass vehicle list (separate from buses; same registration key and merge rules). */
export function createVehicleRepo(db: BusStandDb, now: () => Date = () => new Date()) {
  return {
    /**
     * Adds a vehicle of an active type, or returns the one already on the device with the same key
     * (active or not, whatever its type). The vehicle and its outbox item commit together.
     */
    async add(input: NewVehicle): Promise<Vehicle> {
      const typed = checkText('regNo', input.regNo, MAX_REG_NO);
      const key = regKey(typed);
      if (key.length === 0) throw new ValidationError('regNo');

      return runTx(db, [db.vehicles, db.vehicleTypes, db.outbox], async (tx) => {
        const type = await db.vehicleTypes.get(input.vehicleTypeId);
        if (!type || !type.isActive) throw new ValidationError('vehicleTypeId', 'Unknown or deactivated vehicle type');
        const existing = await db.vehicles.where('regKey').equals(key).first();
        if (existing) return existing;
        const at = now().toISOString();
        const vehicle: Vehicle = {
          id: newId(),
          regNo: typed,
          regKey: key,
          vehicleTypeId: type.id,
          isActive: true,
          createdAt: at,
          updatedAt: at,
        };
        await db.vehicles.add(vehicle);
        await enqueue(tx, 'vehicle', { id: vehicle.id, regNo: vehicle.regNo, vehicleTypeId: vehicle.vehicleTypeId, createdAt: at }, now);
        return vehicle;
      });
    },

    /** The vehicle with this registration key (any spelling of the number), active or not. */
    async findByReg(regNo: string): Promise<Vehicle | null> {
      const key = regKey(regNo);
      if (key.length === 0) return null;
      return (await db.vehicles.where('regKey').equals(key).first()) ?? null;
    },

    /**
     * The vehicle with this registration key, active or not. Also found when it was saved without the
     * zero padding of the canonical form (JH01AB123 for JH01AB0123), or the other way round.
     */
    async findByKey(key: string): Promise<Vehicle | null> {
      return findVehicleByInput(db, key);
    },

    /** Active vehicles whose key contains the query, those that start with it first; each group by key. */
    async suggest(query: string, limit = 8): Promise<Vehicle[]> {
      const key = regKey(query);
      if (key.length === 0 || limit <= 0) return [];
      const out: Vehicle[] = [];
      for (const v of await db.vehicles.where('regKey').startsWith(key).toArray()) {
        if (v.isActive) out.push(v);
        if (out.length >= limit) return out;
      }
      for (const v of await db.vehicles.orderBy('regKey').toArray()) {
        if (v.isActive && v.regKey.includes(key) && !v.regKey.startsWith(key)) out.push(v);
        if (out.length >= limit) break;
      }
      return out;
    },

    /**
     * Lists the vehicle as another type (a relist): updates the local row and queues one `vehicleType`
     * item, together. The same type again changes nothing. `vehicleId` may be an alias of a merged vehicle.
     */
    async setType(vehicleId: string, vehicleTypeId: string, officerId: string): Promise<Vehicle> {
      return runTx(db, [db.vehicles, db.vehicleTypes, db.officers, db.kv, db.outbox], async (tx) => {
        const vehicle = await db.vehicles.get(await canonicalId(db, db.vehicles, vehicleId));
        if (!vehicle) throw new ValidationError('vehicleId', 'Unknown vehicle');
        const type = await db.vehicleTypes.get(vehicleTypeId);
        if (!type || !type.isActive) throw new ValidationError('vehicleTypeId', 'Unknown or deactivated vehicle type');
        const officer = await db.officers.get(await canonicalId(db, db.officers, officerId));
        if (!officer) throw new ValidationError('officerId', 'Unknown officer');
        if (vehicle.vehicleTypeId === type.id) return vehicle;
        const updated: Vehicle = { ...vehicle, vehicleTypeId: type.id, updatedAt: now().toISOString() };
        await db.vehicles.put(updated);
        await enqueue(tx, 'vehicleType', { op: 'setType', id: vehicle.id, vehicleTypeId: type.id, officerId: officer.id }, now);
        return updated;
      });
    },

    /** Active vehicles whose registration contains the query, ignoring case and punctuation; by key. */
    async search(query: string): Promise<Vehicle[]> {
      const key = regKey(query);
      const rows = await db.vehicles.orderBy('regKey').toArray();
      return rows.filter((v) => v.isActive && v.regKey.includes(key));
    },
  };
}

export type VehicleRepo = ReturnType<typeof createVehicleRepo>;
