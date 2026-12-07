import { istDate } from '@/core/businessDate';
import { DayLockedError, NotFoundError, ValidationError } from '@/core/errors';
import { newId } from '@/core/ids';
import type { BusStandDb } from '@/db/client';
import { runTx } from '@/db/runTx';
import { idAliasKey } from '@/db/kvKeys';
import type { Bus, Entry, Officer } from '@/db/schema';
import { enqueue } from './outboxWrite';
import { checkAmountPaise, checkReason, checkTickets } from './validate';

export interface NewEntry {
  busId: string;
  officerId: string;
  tickets: number;
  amountPaise: number;
}

export interface EntryChanges {
  busId?: string;
  tickets?: number;
  amountPaise?: number;
}

export interface BusTotal {
  busId: string;
  regNo: string;
  busType: number;
  entryCount: number;
  tickets: number;
  amountPaise: number;
}

export interface DayView {
  /** Newest first, voided included. */
  entries: Entry[];
  /** Totals and byBus leave out voided entries. */
  entryCount: number;
  tickets: number;
  amountPaise: number;
  /** Highest amount first. */
  byBus: BusTotal[];
}

export function createEntryRepo(db: BusStandDb, now: () => Date = () => new Date()) {
  const today = () => istDate(now());
  const writeTables = () => [db.entries, db.buses, db.officers, db.kv, db.outbox];

  async function load(id: string): Promise<Entry> {
    const e = await db.entries.get(id);
    if (!e) throw new NotFoundError('Entry', id);
    return e;
  }

  /**
   * The id to use for a bus or officer: itself when the row exists, else the canonical id the server
   * merged it into (a form opened before the merge still holds the old id). Unknown ids come back as is.
   */
  async function canonicalId(table: { get(id: string): PromiseLike<unknown> }, id: string): Promise<string> {
    const exists = async (x: string) => (await table.get(x)) !== undefined;
    if (await exists(id)) return id;
    let cur = id;
    for (let hop = 0; hop < 5; hop++) {
      const next = (await db.kv.get(idAliasKey(cur)))?.value;
      if (!next || next === cur) break;
      cur = next;
      if (await exists(cur)) return cur;
    }
    return id;
  }

  async function requireOfficer(officerId: string): Promise<Officer> {
    const o = await db.officers.get(await canonicalId(db.officers, officerId));
    if (!o) throw new ValidationError('officerId', 'Unknown officer');
    return o;
  }

  async function requireBus(busId: string): Promise<Bus> {
    const b = await db.buses.get(await canonicalId(db.buses, busId));
    if (!b) throw new ValidationError('busId', 'Unknown bus');
    return b;
  }

  const repo = {
    async create(input: NewEntry): Promise<Entry> {
      checkTickets(input.tickets);
      checkAmountPaise(input.amountPaise);
      return runTx(db, writeTables(), async (tx) => {
        const bus = await requireBus(input.busId);
        const officer = await requireOfficer(input.officerId);
        const at = now();
        const entry: Entry = {
          id: newId(),
          busId: bus.id,
          officerId: officer.id,
          regNoSnapshot: bus.regNo,
          busTypeSnapshot: bus.busType,
          officerNameSnapshot: officer.name,
          tickets: input.tickets,
          amountPaise: input.amountPaise,
          businessDate: istDate(at),
          deviceCreatedAt: at.toISOString(),
          isVoided: false,
          voidReason: null,
          syncState: 'pending',
          updatedAt: at.toISOString(),
        };
        await db.entries.add(entry);
        await enqueue(
          tx,
          'entryCreate',
          {
            op: 'create',
            id: entry.id,
            busId: entry.busId,
            officerId: entry.officerId,
            tickets: entry.tickets,
            amountPaise: entry.amountPaise,
            deviceCreatedAt: entry.deviceCreatedAt,
          },
          now,
        );
        return entry;
      });
    },

    /** `officerId` is the officer on duty making the change. Returns the entry unchanged when nothing differs. */
    async update(id: string, changes: EntryChanges, officerId: string): Promise<Entry> {
      if (changes.tickets !== undefined) checkTickets(changes.tickets);
      if (changes.amountPaise !== undefined) checkAmountPaise(changes.amountPaise);
      return runTx(db, writeTables(), async (tx) => {
        const current = await load(id);
        if (current.businessDate !== today()) throw new DayLockedError(current.businessDate);

        const diff: EntryChanges = {};
        const busId = changes.busId === undefined ? undefined : await canonicalId(db.buses, changes.busId);
        if (busId !== undefined && busId !== current.busId) diff.busId = busId;
        if (changes.tickets !== undefined && changes.tickets !== current.tickets) diff.tickets = changes.tickets;
        if (changes.amountPaise !== undefined && changes.amountPaise !== current.amountPaise) {
          diff.amountPaise = changes.amountPaise;
        }
        if (Object.keys(diff).length === 0) return current;
        if (current.isVoided) throw new ValidationError('entry', 'A voided entry cannot be changed');
        const onDuty = await requireOfficer(officerId);

        const set: Partial<Entry> = { updatedAt: now().toISOString(), syncState: 'pending' };
        if (diff.tickets !== undefined) set.tickets = diff.tickets;
        if (diff.amountPaise !== undefined) set.amountPaise = diff.amountPaise;
        if (diff.busId !== undefined) {
          const bus = await requireBus(diff.busId);
          set.busId = bus.id;
          set.regNoSnapshot = bus.regNo;
          set.busTypeSnapshot = bus.busType;
        }
        await db.entries.update(id, set);
        await enqueue(tx, 'entryUpdate', { op: 'update', opId: newId(), id, officerId: onDuty.id, ...diff }, now);
        return load(id);
      });
    },

    async voidEntry(id: string, reason: string, officerId: string): Promise<Entry> {
      const why = checkReason(reason);
      return runTx(db, writeTables(), async (tx) => {
        const current = await load(id);
        if (current.businessDate !== today()) throw new DayLockedError(current.businessDate);
        if (current.isVoided) return current;
        const onDuty = await requireOfficer(officerId);
        await db.entries.update(id, {
          isVoided: true,
          voidReason: why,
          syncState: 'pending',
          updatedAt: now().toISOString(),
        });
        await enqueue(tx, 'entryVoid', { op: 'void', opId: newId(), id, officerId: onDuty.id, voidReason: why }, now);
        return load(id);
      });
    },

    async get(id: string): Promise<Entry | null> {
      return (await db.entries.get(id)) ?? null;
    },

    async getDay(date: string): Promise<DayView> {
      const rows = await db.entries.where('businessDate').equals(date).toArray();
      // newest first by device time, ties broken by id (both descending), as the phone app orders them
      rows.sort((a, b) =>
        a.deviceCreatedAt === b.deviceCreatedAt
          ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
          : a.deviceCreatedAt < b.deviceCreatedAt
            ? 1
            : -1,
      );
      const live = rows.filter((e) => !e.isVoided);
      const groups = new Map<string, BusTotal>();
      for (const e of live) {
        const g = groups.get(e.busId) ?? {
          busId: e.busId,
          regNo: e.regNoSnapshot,
          busType: e.busTypeSnapshot,
          entryCount: 0,
          tickets: 0,
          amountPaise: 0,
        };
        g.entryCount += 1;
        g.tickets += e.tickets;
        g.amountPaise += e.amountPaise;
        groups.set(e.busId, g);
      }
      return {
        entries: rows,
        entryCount: live.length,
        tickets: live.reduce((s, e) => s + e.tickets, 0),
        amountPaise: live.reduce((s, e) => s + e.amountPaise, 0),
        byBus: [...groups.values()].sort((a, b) => b.amountPaise - a.amountPaise),
      };
    },
  };

  return {
    ...repo,
    // Names used by the web plan; same behaviour as create / voidEntry / getDay.
    add: repo.create,
    void: repo.voidEntry,
    day: repo.getDay,
  };
}
