/** The fields of a fee-history row that decide the fee on a date. */
export interface FeeLike {
  id: string;
  vehicleTypeId: string;
  feePaise: number;
  /** YYYY-MM-DD business date. */
  effectiveFrom: string;
  /** ISO-8601 instant of the change. */
  createdAt: string;
}

const instant = (s: string) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? -Infinity : t;
};

/**
 * The fee of a vehicle type on a business date: the row with the latest effectiveFrom on or before
 * the date; ties go to the latest change (createdAt, then id, as the server orders them). Null when
 * the type has no fee then. Fee rows are a history and are never edited.
 */
export function feeFor(history: readonly FeeLike[], typeId: string, date: string): number | null {
  let best: FeeLike | null = null;
  for (const row of history) {
    if (row.vehicleTypeId !== typeId || row.effectiveFrom > date) continue;
    if (!best || newer(row, best)) best = row;
  }
  return best ? best.feePaise : null;
}

function newer(a: FeeLike, b: FeeLike): boolean {
  if (a.effectiveFrom !== b.effectiveFrom) return a.effectiveFrom > b.effectiveFrom;
  const ta = instant(a.createdAt);
  const tb = instant(b.createdAt);
  if (ta !== tb) return ta > tb;
  return a.id > b.id;
}
