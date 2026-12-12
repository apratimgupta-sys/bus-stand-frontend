import type { Transaction } from 'dexie';
import { istDate } from '@/core/businessDate';
import { DayLockedError, NotFoundError, ValidationError } from '@/core/errors';
import { feeFor } from '@/core/fees';
import { newId } from '@/core/ids';
import { regKey } from '@/core/keys';
import { SHIFTS, shiftOf, type Shift } from '@/core/shift';
import type { BusStandDb } from '@/db/client';
import { runTx } from '@/db/runTx';
import type { Officer, Pass, Vehicle } from '@/db/schema';
import { checkReg } from '@/core/regNo';
import { MAX_REG_NO } from '@/core/limits';
import { canonicalId } from './canonical';
import { enqueue } from './outboxWrite';
import { checkReason, checkText } from './validate';
import { findVehicleByInput } from './vehicleRepo';

export interface NewPass {
  vehicleId: string;
  /** The officer on duty, who collected the fee. */
  officerId: string;
}

export interface NewPassWithVehicle {
  /** As typed; saved in its canonical form (zero-padded serial) when the format is recognised. */
  regNo: string;
  /** The type of the pass; also the vehicle's type when it is new, or when `relist` is set. */
  vehicleTypeId: string;
  officerId: string;
  /** List an existing vehicle as `vehicleTypeId` from now on (queues a setType). */
  relist?: boolean;
}

/** The new-pass flow when no registration was typed: the pass has no vehicle. */
export interface NewPassWithoutVehicle {
  vehicleTypeId: string;
  officerId: string;
}

export interface PassWithVehicle {
  pass: Pass;
  vehicle: Vehicle;
  /** False when the number was already on the device. */
  vehicleCreated: boolean;
}

export interface PassTypeTotal {
  vehicleTypeId: string;
  vehicleTypeName: string;
  count: number;
  feePaise: number;
}

export interface PassShiftTotal {
  shift: Shift;
  count: number;
  feePaise: number;
}

export interface PassTotals {
  /** Non-voided passes only. */
  count: number;
  feePaise: number;
  /** Types with passes that day, in fee-list display order. */
  byType: PassTypeTotal[];
  /** Always both shifts, morning first. */
  byShift: PassShiftTotal[];
}

export interface PassDayView {
  /** Newest first, voided included. */
  passes: Pass[];
  totals: PassTotals;
}

/** Thrown as ValidationError(NO_FEES) when the device has no fee for the type: "Sync once to load the fees". */
export const NO_FEES = 'NO_FEES';

export function createPassRepo(db: BusStandDb, now: () => Date = () => new Date()) {
  const today = () => istDate(now());
  const writeTables = () => [db.passes, db.vehicles, db.officers, db.vehicleTypes, db.feeHistory, db.kv, db.outbox];

  async function load(id: string): Promise<Pass> {
    const p = await db.passes.get(id);
    if (!p) throw new NotFoundError('Pass', id);
    return p;
  }

  async function requireVehicle(vehicleId: string): Promise<Vehicle> {
    const v = await db.vehicles.get(await canonicalId(db, db.vehicles, vehicleId));
    if (!v) throw new ValidationError('vehicleId', 'Unknown vehicle');
    return v;
  }

  async function requireActiveType(typeId: string) {
    const type = await db.vehicleTypes.get(typeId);
    if (!type || !type.isActive) throw new ValidationError('vehicleTypeId', 'Unknown or deactivated vehicle type');
    return type;
  }

  /** Inserts the pass for `vehicle` (already stored; null: no registration) with `typeId`'s fee, and its outbox item. */
  async function insertPass(tx: Transaction, vehicle: Vehicle | null, typeId: string, officer: Officer): Promise<Pass> {
    const at = now();
    const businessDate = istDate(at);
    const { name, feePaise } = await charge(typeId, businessDate);
    const pass: Pass = {
      id: newId(),
      vehicleId: vehicle?.id ?? null,
      regNoSnapshot: vehicle?.regNo ?? null,
      vehicleTypeId: typeId,
      vehicleTypeNameSnapshot: name,
      feePaise,
      feeDiffers: false,
      officerId: officer.id,
      officerNameSnapshot: officer.name,
      businessDate,
      shift: shiftOf(at),
      deviceCreatedAt: at.toISOString(),
      isVoided: false,
      voidReason: null,
      syncState: 'pending',
      updatedAt: at.toISOString(),
    };
    await db.passes.add(pass);
    await enqueue(
      tx,
      'passCreate',
      {
        op: 'create',
        id: pass.id,
        vehicleId: pass.vehicleId,
        officerId: pass.officerId,
        vehicleTypeId: pass.vehicleTypeId,
        feePaise: pass.feePaise,
        deviceCreatedAt: pass.deviceCreatedAt,
      },
      now,
    );
    return pass;
  }

  async function requireOfficer(officerId: string): Promise<Officer> {
    const o = await db.officers.get(await canonicalId(db, db.officers, officerId));
    if (!o) throw new ValidationError('officerId', 'Unknown officer');
    return o;
  }

  /** The type's name and its listed fee on `date`, from the local copy of the fee list. */
  async function charge(typeId: string, date: string): Promise<{ name: string; feePaise: number }> {
    if ((await db.feeHistory.count()) === 0) throw new ValidationError(NO_FEES, 'The fee list has not been loaded');
    const fee = feeFor(await db.feeHistory.where('vehicleTypeId').equals(typeId).toArray(), typeId, date);
    if (fee === null) throw new ValidationError(NO_FEES, 'No fee for this vehicle type');
    const type = await db.vehicleTypes.get(typeId);
    if (!type) throw new ValidationError('vehicleTypeId', 'Unknown vehicle type');
    return { name: type.name, feePaise: fee };
  }

  return {
    /**
     * Records one vehicle passing, now. Type and fee are the vehicle's type and that type's fee on
     * today's IST date, frozen on the pass; the pass and its outbox item commit together.
     */
    async create(input: NewPass): Promise<Pass> {
      return runTx(db, writeTables(), async (tx) => {
        const vehicle = await requireVehicle(input.vehicleId);
        const officer = await requireOfficer(input.officerId);
        return insertPass(tx, vehicle, vehicle.vehicleTypeId, officer);
      });
    },

    /**
     * The new-pass flow: finds the vehicle by number (any saved spelling) or creates it as `vehicleTypeId`,
     * lists an existing one as that type when `relist` is set, then records the pass with that type's fee
     * for today (IST). One transaction, so nothing is kept when the fee list is missing (NO_FEES).
     */
    async createWithVehicle(input: NewPassWithVehicle): Promise<PassWithVehicle> {
      const typed = checkText('regNo', input.regNo, MAX_REG_NO);
      const check = checkReg(typed);
      if (check.key.length === 0) throw new ValidationError('regNo');
      return runTx(db, writeTables(), async (tx) => {
        const type = await requireActiveType(input.vehicleTypeId);
        const officer = await requireOfficer(input.officerId);
        let vehicle = await findVehicleByInput(db, typed);
        const vehicleCreated = !vehicle;
        if (!vehicle) {
          const at = now().toISOString();
          vehicle = {
            id: newId(),
            regNo: check.canonical,
            regKey: regKey(check.canonical),
            vehicleTypeId: type.id,
            isActive: true,
            createdAt: at,
            updatedAt: at,
          };
          await db.vehicles.add(vehicle);
          await enqueue(
            tx,
            'vehicle',
            { id: vehicle.id, regNo: vehicle.regNo, vehicleTypeId: vehicle.vehicleTypeId, createdAt: at },
            now,
          );
        } else if (input.relist && vehicle.vehicleTypeId !== type.id) {
          vehicle = { ...vehicle, vehicleTypeId: type.id, updatedAt: now().toISOString() };
          await db.vehicles.put(vehicle);
          await enqueue(tx, 'vehicleType', { op: 'setType', id: vehicle.id, vehicleTypeId: type.id, officerId: officer.id }, now);
        }
        const pass = await insertPass(tx, vehicle, type.id, officer);
        return { pass, vehicle, vehicleCreated };
      });
    },

    /**
     * The new-pass flow with the registration left empty: a pass of `vehicleTypeId` at today's fee (IST),
     * with no vehicle and no registration. No vehicle is created.
     */
    async createWithoutVehicle(input: NewPassWithoutVehicle): Promise<Pass> {
      return runTx(db, writeTables(), async (tx) => {
        const type = await requireActiveType(input.vehicleTypeId);
        const officer = await requireOfficer(input.officerId);
        return insertPass(tx, null, type.id, officer);
      });
    },

    /** Same-day void with a reason (`officerId` is the officer on duty). A voided pass is returned as is. */
    async voidPass(id: string, reason: string, officerId: string): Promise<Pass> {
      const why = checkReason(reason);
      return runTx(db, writeTables(), async (tx) => {
        const current = await load(id);
        if (current.businessDate !== today()) throw new DayLockedError(current.businessDate);
        if (current.isVoided) return current;
        const onDuty = await requireOfficer(officerId);
        await db.passes.update(id, { isVoided: true, voidReason: why, syncState: 'pending', updatedAt: now().toISOString() });
        await enqueue(tx, 'passVoid', { op: 'void', opId: newId(), id, officerId: onDuty.id, voidReason: why }, now);
        return load(id);
      });
    },

    async get(id: string): Promise<Pass | null> {
      return (await db.passes.get(id)) ?? null;
    },

    async getDay(date: string): Promise<PassDayView> {
      const rows = await db.passes.where('businessDate').equals(date).toArray();
      // newest first by device time, ties broken by id (both descending), as entries
      rows.sort((a, b) =>
        a.deviceCreatedAt === b.deviceCreatedAt
          ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
          : a.deviceCreatedAt < b.deviceCreatedAt
            ? 1
            : -1,
      );
      const live = rows.filter((p) => !p.isVoided);

      const byType = new Map<string, PassTypeTotal>();
      const byShift = new Map<Shift, PassShiftTotal>(SHIFTS.map((s) => [s, { shift: s, count: 0, feePaise: 0 }]));
      for (const p of live) {
        const t = byType.get(p.vehicleTypeId) ?? {
          vehicleTypeId: p.vehicleTypeId,
          vehicleTypeName: p.vehicleTypeNameSnapshot,
          count: 0,
          feePaise: 0,
        };
        t.count += 1;
        t.feePaise += p.feePaise;
        byType.set(p.vehicleTypeId, t);
        const s = byShift.get(p.shift);
        if (s) {
          s.count += 1;
          s.feePaise += p.feePaise;
        }
      }
      const order = new Map((await db.vehicleTypes.toArray()).map((t) => [t.id, t.sortOrder]));
      const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER;
      return {
        passes: rows,
        totals: {
          count: live.length,
          feePaise: live.reduce((sum, p) => sum + p.feePaise, 0),
          byType: [...byType.values()].sort(
            (a, b) => rank(a.vehicleTypeId) - rank(b.vehicleTypeId) || a.vehicleTypeName.localeCompare(b.vehicleTypeName),
          ),
          byShift: [...byShift.values()],
        },
      };
    },
  };
}

export type PassRepo = ReturnType<typeof createPassRepo>;
