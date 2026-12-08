import type { BusStandDb } from '@/db/client';
import { idAliasKey } from '@/db/kvKeys';

/**
 * The id to use for a bus, officer or vehicle: itself when the row exists, else the canonical id the
 * server merged it into (a form opened before the merge still holds the old id; see remapId's alias).
 * Unknown ids come back as they are.
 */
export async function canonicalId(
  db: BusStandDb,
  table: { get(id: string): PromiseLike<unknown> },
  id: string,
): Promise<string> {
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
