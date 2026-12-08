import { feeFor } from '@/core/fees';
import type { BusStandDb } from '@/db/client';
import type { FeeRow, VehicleType } from '@/db/schema';

/**
 * The device's read-only copy of the fee list, filled by pull (fee changes are online-only API calls,
 * never queued here).
 */
export function createFeeRepo(db: BusStandDb) {
  return {
    /** Every vehicle type, deactivated included, by display order then name. */
    async types(): Promise<VehicleType[]> {
      const rows = await db.vehicleTypes.toArray();
      return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    },

    /** Every fee row, future ones included, newest change first. */
    async history(): Promise<FeeRow[]> {
      const rows = await db.feeHistory.toArray();
      return rows.sort((a, b) =>
        a.createdAt === b.createdAt ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.createdAt < b.createdAt ? 1 : -1,
      );
    },

    /** The fee of a type on a business date (YYYY-MM-DD), or null when it has none then. */
    async currentFee(typeId: string, date: string): Promise<number | null> {
      return feeFor(await db.feeHistory.where('vehicleTypeId').equals(typeId).toArray(), typeId, date);
    },

    /** False until the first pull brought the fee list: New pass is disabled until then. */
    async hasFees(): Promise<boolean> {
      return (await db.feeHistory.count()) > 0;
    },
  };
}

export type FeeRepo = ReturnType<typeof createFeeRepo>;
