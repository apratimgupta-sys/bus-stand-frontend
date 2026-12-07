/** Keys of the `kv` table shared between modules. */

/** Id of the officer on duty (written by the duty picker, rewritten by sync when the server merges officers). */
export const DUTY_OFFICER_KEY = 'dutyOfficerId';

/**
 * Server clock minus phone clock in ms (integer text), measured when the last pull arrived. Today shows
 * the "phone clock looks wrong" banner when it is more than CLOCK_SKEW_LIMIT_MS either way.
 */
export const SERVER_CLOCK_OFFSET_KEY = 'serverClockOffsetMs';

/** Same threshold as the server's clock-suspect rule (sync contract). */
export const CLOCK_SKEW_LIMIT_MS = 5 * 60_000;

/**
 * Alias left by remapIdSync when the server merged a local bus or officer into another id: old id ->
 * canonical id. A form opened before the merge still holds the old id; the repos resolve it here.
 */
export const ID_ALIAS_PREFIX = 'idAlias:';
export const idAliasKey = (oldId: string) => `${ID_ALIAS_PREFIX}${oldId}`;

/** Fallback cross-tab sync lock when navigator.locks is missing: JSON {owner, expiresAt} (ms). */
export const SYNC_LEASE_KEY = 'syncLease';
