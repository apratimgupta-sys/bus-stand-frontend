import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const load = async (value: string | undefined) => {
  vi.resetModules();
  if (value === undefined) vi.stubEnv('VITE_TICKET_ENTRIES', '');
  else vi.stubEnv('VITE_TICKET_ENTRIES', value);
  return import('@/config/features');
};

describe('features', () => {
  it('Ticket Entries are off when unset or not "true", and the counter starts on /pass', async () => {
    for (const v of [undefined, '', 'false', '1']) {
      const f = await load(v);
      expect(f.TICKET_ENTRIES_ENABLED).toBe(false);
      expect(f.COUNTER_HOME).toBe('/pass');
    }
  });

  it('"true" turns them on and the counter starts on /', async () => {
    const f = await load('true');
    expect(f.TICKET_ENTRIES_ENABLED).toBe(true);
    expect(f.COUNTER_HOME).toBe('/');
  });
});
