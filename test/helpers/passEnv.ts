import { createPassRepo } from '@/repos/passRepo';
import { createVehicleRepo } from '@/repos/vehicleRepo';
import { counterEnv } from './counterEnv';
import { VT, seedFeeCache } from './feeFixtures';
import type { openTestDb } from './testDb';

/** The counter env plus the fee list (unless `fees: false`), the vehicle and pass repos and three vehicles. */
export async function passEnv(db: ReturnType<typeof openTestDb>, opts: { now?: () => Date; fees?: boolean } = {}) {
  const env = await counterEnv(db, { now: opts.now });
  if (opts.fees !== false) await seedFeeCache(db);
  const vehicles = createVehicleRepo(db, opts.now);
  const passes = createPassRepo(db, opts.now);
  const car = opts.fees === false ? null : await vehicles.add({ regNo: 'JH01CC1111', vehicleTypeId: VT.car });
  const bus = opts.fees === false ? null : await vehicles.add({ regNo: 'JH02BB2222', vehicleTypeId: VT.busInter });
  const tempo = opts.fees === false ? null : await vehicles.add({ regNo: 'JH03TT3333', vehicleTypeId: VT.tempo });
  return { ...env, vehicles, passes, car: car!, bus: bus!, tempo: tempo! };
}
