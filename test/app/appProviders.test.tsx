import { act, render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/AppProviders';
import { REFRESH_TOKEN_KEY, ROLE_KEY } from '@/api/authRepo';
import { openDb } from '@/db/client';
import { useSessionStore } from '@/state/session';
import { syncScheduler } from '@/sync/syncScheduler';

// A stand-in with the real scheduler's rule: start does nothing while one is active.
let active = 0;
let startCalls = 0;
let stopCalls = 0;

async function seedSession(role: 'Officer' | 'Admin') {
  const db = openDb();
  await db.kv.bulkPut([
    { key: ROLE_KEY, value: role },
    { key: REFRESH_TOKEN_KEY, value: 'r' },
  ]);
  db.close();
}

describe('AppProviders sync scheduler lifecycle', () => {
  beforeEach(() => {
    active = startCalls = stopCalls = 0;
    useSessionStore.setState({ state: 'signedOut', ready: false });
    vi.spyOn(syncScheduler, 'start').mockImplementation(() => {
      startCalls++;
      if (active === 0) active = 1;
    });
    vi.spyOn(syncScheduler, 'stop').mockImplementation(() => {
      stopCalls++;
      active = 0;
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const db = openDb();
    await db.delete();
  });

  const mount = () =>
    render(
      <StrictMode>
        <AppProviders>
          <div />
        </AppProviders>
      </StrictMode>,
    );

  it('an officer session leaves exactly one running scheduler under StrictMode', async () => {
    await seedSession('Officer');
    mount();
    await waitFor(() => expect(useSessionStore.getState().state).toBe('officer'));
    await waitFor(() => expect(startCalls).toBeGreaterThan(0));
    expect(active).toBe(1);
    expect(startCalls - stopCalls).toBe(1); // every extra start was paired with a stop
  });

  it('an admin session never starts it', async () => {
    await seedSession('Admin');
    mount();
    await waitFor(() => expect(useSessionStore.getState().state).toBe('admin'));
    await act(async () => {});
    expect(startCalls).toBe(0);
    expect(active).toBe(0);
  });

  it.each(['signedOut', 'expired'] as const)('stops when the session becomes %s', async (next) => {
    await seedSession('Officer');
    mount();
    await waitFor(() => expect(active).toBe(1));
    act(() => useSessionStore.setState({ state: next }));
    await waitFor(() => expect(active).toBe(0));
  });

  it('unmounting stops it', async () => {
    await seedSession('Officer');
    const view = mount();
    await waitFor(() => expect(active).toBe(1));
    view.unmount();
    expect(active).toBe(0);
  });
});
