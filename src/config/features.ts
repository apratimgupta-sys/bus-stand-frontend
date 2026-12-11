/**
 * Ticket Entries (the bus ticket module) are hidden from the UI unless the build sets
 * VITE_TICKET_ENTRIES=true. The code, local data and sync stay in place either way.
 */
export const TICKET_ENTRIES_ENABLED: boolean = import.meta.env.VITE_TICKET_ENTRIES === 'true';

/** Where the counter starts: the Ticket Entries home when the module is on, otherwise Vehicle Pass. */
export const COUNTER_HOME: string = TICKET_ENTRIES_ENABLED ? '/' : '/pass';
