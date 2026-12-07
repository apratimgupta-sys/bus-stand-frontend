import { render } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { vi } from 'vitest';
import type { AuthRepo } from '@/api/authRepo';
import { appRoutes } from '@/app/router';
import { ServicesContext, type Services } from '@/app/services';
import { BusType } from '@/core/busType';
import { createBusRepo } from '@/repos/busRepo';
import { createDutyRepo } from '@/repos/dutyRepo';
import { createEntryRepo } from '@/repos/entryRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { useSessionStore, type SessionState } from '@/state/session';
import { useSyncStatus } from '@/sync/syncScheduler';
import { usePersistenceStore } from '@/pwa/storage';
import { openTestDb } from './testDb';

/** A sign-in stand-in: `login` and `logout` are mocks the test scripts. */
export function fakeAuth(overrides: Partial<AuthRepo> = {}): AuthRepo {
  return {
    api: {} as AuthRepo['api'],
    restore: vi.fn(async () => {}),
    login: vi.fn(),
    logout: vi.fn(async () => {
      useSessionStore.setState({ state: 'signedOut', ready: true });
      return { pending: 0 };
    }),
    deviceId: vi.fn(async () => 'dev'),
    ...overrides,
  } as AuthRepo;
}

/** Repos over one test database that all read the same clock (default: the real one). */
export async function counterEnv(
  db: ReturnType<typeof openTestDb>,
  opts: { now?: () => Date; seedDuty?: boolean; seedOfficer?: boolean } = {},
) {
  const now = opts.now ?? (() => new Date());
  const officers = createOfficerRepo(db, now);
  const buses = createBusRepo(db, now);
  const entries = createEntryRepo(db, now);
  const duty = createDutyRepo(db);
  const officer = opts.seedOfficer === false ? undefined : await officers.add('Rakesh Kumar');
  if (officer && opts.seedDuty !== false) await duty.set(officer.id);
  const inter = await buses.add('JH01AB1234', BusType.Interstate);
  const intra = await buses.add('JH05C7781', BusType.Intrastate);
  return { officers, buses, entries, duty, officer: officer!, inter, intra };
}

export interface RenderOptions {
  session?: SessionState;
  auth?: AuthRepo;
  db?: ReturnType<typeof openTestDb>;
}

/** Renders the real routes at `path` with a signed-in (or not) session. */
export function renderApp(path: string, opts: RenderOptions = {}) {
  const db = opts.db ?? openTestDb();
  const auth = opts.auth ?? fakeAuth();
  useSessionStore.setState({ state: opts.session ?? 'officer', ready: true });
  useSyncStatus.setState({ state: 'idle', pendingCount: 0, errorCode: undefined, blocked: undefined, clockOffsetMs: undefined, clockWarning: false }, true);
  usePersistenceStore.setState({ status: 'unknown' });
  const services: Services = { db, auth, duty: createDutyRepo(db) };
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const view = render(
    <ServicesContext.Provider value={services}>
      <RouterProvider router={router} />
    </ServicesContext.Provider>,
  );
  return { router, db, auth, services, ...view };
}

export const pathOf = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;
