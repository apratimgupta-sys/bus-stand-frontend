import type { Transaction } from 'dexie';
import { newId } from '@/core/ids';
import type { OutboxKind, OutboxRow } from '@/db/schema';

/**
 * Inserts an outbox item inside the caller's rw transaction (which must include `outbox`), so the row
 * and its outbox item commit together. The row id is the opId: update and void payloads carry it, other
 * kinds get a fresh id. seq is max(seq)+1, read in the same transaction; the unique &seq index backs it up.
 */
export async function enqueue(tx: Transaction, kind: OutboxKind, payload: object, now: () => Date): Promise<string> {
  const table = tx.table<OutboxRow, string>('outbox');
  const opId = (payload as { opId?: string }).opId;
  const id = opId ?? newId();
  const last = await table.orderBy('seq').last();
  await table.add({
    id,
    kind,
    payloadJson: JSON.stringify(payload),
    createdAt: now().toISOString(),
    attempts: 0,
    lastError: null,
    seq: (last?.seq ?? 0) + 1,
  });
  return id;
}
