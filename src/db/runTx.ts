import type { Table, Transaction } from 'dexie';
import type { BusStandDb } from './client';

/**
 * `db.transaction('rw', tables, fn)` that rethrows exactly what `fn` threw. Dexie turns an error whose
 * name matches one of its own (for example NotFoundError) into a DexieError, which would break
 * `instanceof` checks on our error classes; the transaction still aborts and rolls back.
 */
export async function runTx<T>(
  db: BusStandDb,
  tables: Table[],
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  let thrown: { error: unknown } | undefined;
  try {
    return await db.transaction('rw', tables, async (tx: Transaction) => {
      try {
        return await fn(tx);
      } catch (error) {
        thrown = { error };
        throw error;
      }
    });
  } catch (e) {
    throw thrown ? thrown.error : e;
  }
}
