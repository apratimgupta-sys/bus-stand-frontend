import { describe, expect, it } from 'vitest';
import { BusType } from '@/core/busType';
import { ValidationError } from '@/core/errors';
import { createBusRepo } from '@/repos/busRepo';
import { clearOutbox, openTestDb, pending } from '../helpers/testDb';

function setup() {
  const db = openTestDb();
  return { db, buses: createBusRepo(db) };
}

describe('busRepo', () => {
  it('adding_same_bus_in_two_formats_returns_one_bus_and_one_outbox_item', async () => {
    const { db, buses } = setup();
    const a = await buses.add('JH01AB1234', BusType.Interstate);
    const b = await buses.add(' jh 01-ab 1234 ', BusType.Intrastate);
    expect(b.id).toBe(a.id);
    expect(b.busType).toBe(BusType.Interstate);
    const items = await pending(db);
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe('bus');
    expect(JSON.parse(items[0]!.payloadJson)).toEqual({
      id: a.id,
      regNo: 'JH01AB1234',
      busType: 2,
      createdAt: a.createdAt,
    });
  });

  it('stores regNo trimmed as typed with its key', async () => {
    const { buses } = setup();
    const a = await buses.add('  jh 01-ab 1234 ', BusType.Intrastate);
    expect(a.regNo).toBe('jh 01-ab 1234');
    expect(a.regKey).toBe('JH01AB1234');
    expect(a.isActive).toBe(true);
  });

  it('returns an inactive bus with the same key and queues nothing', async () => {
    const { db, buses } = setup();
    const a = await buses.add('JH01AB1234', BusType.Interstate);
    await clearOutbox(db);
    await db.buses.toCollection().modify({ isActive: false });
    const b = await buses.add('jh01ab1234', BusType.Interstate);
    expect(b.id).toBe(a.id);
    expect(b.isActive).toBe(false);
    expect(await pending(db)).toHaveLength(0);
  });

  it('findByReg finds any spelling, active or not', async () => {
    const { buses } = setup();
    const a = await buses.add('JH01AB1234', BusType.Interstate);
    expect((await buses.findByReg('jh-01 ab1234'))?.id).toBe(a.id);
    expect(await buses.findByReg('---')).toBeNull();
    expect(await buses.findByReg('zz')).toBeNull();
  });

  it('search matches on reg key among active buses', async () => {
    const { buses } = setup();
    await buses.add('JH01AB1234', BusType.Interstate);
    await buses.add('BR 06 C 7781', BusType.Intrastate);
    expect((await buses.search('ab-12')).map((b) => b.regNo)).toEqual(['JH01AB1234']);
    expect((await buses.search('br06')).map((b) => b.regNo)).toEqual(['BR 06 C 7781']);
    expect(await buses.search('zzz')).toEqual([]);
    expect(await buses.search('')).toHaveLength(2);
  });

  it('search skips inactive buses', async () => {
    const { db, buses } = setup();
    await buses.add('JH01AB1234', BusType.Interstate);
    await db.buses.toCollection().modify({ isActive: false });
    expect(await buses.search('')).toEqual([]);
  });

  it('rejects bad registration numbers and bus types', async () => {
    const { db, buses } = setup();
    const field = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).field;
      }
      throw new Error('did not throw');
    };
    expect(await field(buses.add('   ', BusType.Interstate))).toBe('regNo');
    expect(await field(buses.add('---', BusType.Interstate))).toBe('regNo');
    expect(await field(buses.add('A'.repeat(21), BusType.Interstate))).toBe('regNo');
    expect(await field(buses.add('JH01', 3 as BusType))).toBe('busType');
    expect(await field(buses.add('JH01\u0000AB', BusType.Interstate))).toBe('regNo');
    await expect(buses.add('A'.repeat(20), BusType.Interstate)).resolves.toBeDefined();
    expect(await pending(db)).toHaveLength(1);
  });
});
