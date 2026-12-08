import { ValidationError } from '@/core/errors';
import { newId } from '@/core/ids';
import { regKey } from '@/core/keys';
import { MAX_REG_NO } from '@/core/limits';
import type { BusStandDb } from '@/db/client';
import { runTx } from '@/db/runTx';
import type { Vehicle } from '@/db/schema';
import { enqueue } from './outboxWrite';
import { checkText } from './validate';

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

    /** Active vehicles whose registration contains the query, ignoring case and punctuation; by key. */
    async search(query: string): Promise<Vehicle[]> {
      const key = regKey(query);
      const rows = await db.vehicles.orderBy('regKey').toArray();
      return rows.filter((v) => v.isActive && v.regKey.includes(key));
    },
  };
}

export type VehicleRepo = ReturnType<typeof createVehicleRepo>;
