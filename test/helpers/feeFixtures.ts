import type { BusStandDb } from '@/db/client';
import type { FeeRow, VehicleType } from '@/db/schema';

/** Vehicle type ids of the seeded fee list (the server's are UUIDs; any string works on the device). */
export const VT = {
  busIntra: 'vt-bus-intra',
  busInter: 'vt-bus-inter',
  car: 'vt-car',
  goods: 'vt-goods',
  tempo: 'vt-tempo',
} as const;

export const seedTypes: VehicleType[] = [
  { id: VT.busIntra, name: 'Bus (intrastate)', sortOrder: 1, isActive: true },
  { id: VT.busInter, name: 'Bus (interstate)', sortOrder: 2, isActive: true },
  { id: VT.car, name: 'Car', sortOrder: 3, isActive: true },
  { id: VT.goods, name: 'Goods vehicle', sortOrder: 4, isActive: true },
  { id: VT.tempo, name: 'Tempo', sortOrder: 5, isActive: true },
];

export function feeRow(over: Partial<FeeRow> & Pick<FeeRow, 'id' | 'vehicleTypeId' | 'feePaise'>): FeeRow {
  return {
    effectiveFrom: '2000-01-01',
    changedByRole: 'System',
    officerName: null,
    reason: 'Initial fee',
    createdAt: '2026-12-08T00:00:00.000Z',
    ...over,
  };
}

export const seedFees: FeeRow[] = [
  feeRow({ id: 'fee-bus-intra', vehicleTypeId: VT.busIntra, feePaise: 15000 }),
  feeRow({ id: 'fee-bus-inter', vehicleTypeId: VT.busInter, feePaise: 15000 }),
  feeRow({ id: 'fee-car', vehicleTypeId: VT.car, feePaise: 5000 }),
  feeRow({ id: 'fee-goods', vehicleTypeId: VT.goods, feePaise: 5000 }),
  feeRow({ id: 'fee-tempo', vehicleTypeId: VT.tempo, feePaise: 2000 }),
];

/** Fills the local fee cache as a pull would. */
export async function seedFeeCache(db: BusStandDb): Promise<void> {
  await db.vehicleTypes.bulkPut(seedTypes);
  await db.feeHistory.bulkPut(seedFees);
}
