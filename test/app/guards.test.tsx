import { render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appRoutes } from '@/app/router';
import { ServicesContext, type Services } from '@/app/services';
import { createAuthRepo } from '@/api/authRepo';
import { createDutyRepo } from '@/repos/dutyRepo';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import { useUpdateStore } from '@/pwa/updateStore';
import { useSessionStore, type SessionState } from '@/state/session';
import { openTestDb } from '../helpers/testDb';

async function renderAt(path: string, session: SessionState, opts: { duty?: boolean; ready?: boolean } = {}) {
  const db = openTestDb();
  await db.officers.put({
    id: 'o1',
    name: 'Asha',
    nameKey: 'asha',
    isActive: true,
    updatedAt: '2026-12-07T00:00:00.000Z',
  } as never);
  if (opts.duty) await db.kv.put({ key: DUTY_OFFICER_KEY, value: 'o1' });
  useSessionStore.setState({ state: session, ready: opts.ready ?? true });
  const services: Services = { db, auth: createAuthRepo(db), duty: createDutyRepo(db) };
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <ServicesContext.Provider value={services}>
      <RouterProvider router={router} />
    </ServicesContext.Provider>,
  );
  return router;
}

const at = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;

describe('route guards', () => {
  beforeEach(() => {
    useSessionStore.setState({ state: 'signedOut', ready: false });
  });

  it('waits for the stored session before redirecting anyone', async () => {
    const router = await renderAt('/', 'signedOut', { ready: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(at(router)).toBe('/');
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it.each(['/', '/duty', '/entry/new', '/entry/abc', '/entry/abc/edit', '/bus/new', '/admin', '/admin/entry/abc', '/admin/manage/buses'])(
    'signed out on %s goes to /login',
    async (path) => {
      const router = await renderAt(path, 'signedOut');
      await waitFor(() => expect(at(router)).toBe('/login'));
      expect(screen.getByRole('heading', { name: 'Bus Stand MIS' })).toBeInTheDocument();
    },
  );

  it('an expired session goes to /login too', async () => {
    const router = await renderAt('/', 'expired');
    await waitFor(() => expect(at(router)).toBe('/login'));
  });

  it.each(['/admin', '/admin/entry/abc', '/admin/manage/password'])('officer on %s goes to /', async (path) => {
    const router = await renderAt(path, 'officer', { duty: true });
    await waitFor(() => expect(at(router)).toBe('/'));
    expect(await screen.findByRole('heading', { name: /^Today, \d+ \w+$/ })).toBeInTheDocument();
  });

  it.each(['/', '/duty', '/entry/new', '/entry/abc', '/entry/abc/edit', '/bus/new'])('admin on %s goes to /admin/dashboard', async (path) => {
    const router = await renderAt(path, 'admin');
    await waitFor(() => expect(at(router)).toBe('/admin/dashboard'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });

  it.each(['/', '/entry/new', '/entry/abc', '/entry/abc/edit', '/bus/new'])(
    'officer with no duty officer on %s goes to /duty',
    async (path) => {
      const router = await renderAt(path, 'officer', { duty: false });
      await waitFor(() => expect(at(router)).toBe('/duty'));
      expect(await screen.findByRole('heading', { name: 'Who is on duty?' })).toBeInTheDocument();
    },
  );

  it('officer with a duty officer sees the counter screens', async () => {
    const router = await renderAt('/entry/new', 'officer', { duty: true });
    expect(await screen.findByRole('heading', { name: 'New entry' })).toBeInTheDocument();
    expect(at(router)).toBe('/entry/new');
  });

  it('officer can open /duty without a duty officer', async () => {
    const router = await renderAt('/duty', 'officer', { duty: false });
    expect(await screen.findByRole('heading', { name: 'Who is on duty?' })).toBeInTheDocument();
    expect(at(router)).toBe('/duty');
  });

  it('signed-in people leave /login for their home', async () => {
    const officer = await renderAt('/login', 'officer', { duty: true });
    await waitFor(() => expect(at(officer)).toBe('/'));
  });

  it('admin on /admin/manage/:tab and /admin?date= stays put', async () => {
    const router = await renderAt('/admin/manage/rejected', 'admin');
    expect(await screen.findByRole('heading', { name: 'Manage' })).toBeInTheDocument();
    expect(at(router)).toBe('/admin/manage/rejected');
  });
});

describe('update banner on the routes', () => {
  beforeEach(() => {
    useSessionStore.setState({ state: 'signedOut', ready: false });
    useUpdateStore.setState({ needRefresh: true, updateSW: async () => {} });
  });
  afterEach(() => useUpdateStore.setState({ needRefresh: false, updateSW: null }));

  it.each(['/entry/new', '/entry/abc/edit', '/bus/new'])('is not offered over the entry form %s', async (path) => {
    const router = await renderAt(path, 'officer', { duty: true });
    await waitFor(() => expect(at(router)).toBe(path));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('A new version is ready.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Update' })).toBeNull();
  });

  it('is not offered over the admin correction form', async () => {
    const router = await renderAt('/admin/entry/abc', 'admin');
    await waitFor(() => expect(at(router)).toBe('/admin/entry/abc'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('A new version is ready.')).toBeNull();
  });

  it('is offered on Today, and appears when the officer leaves the form', async () => {
    const router = await renderAt('/entry/new', 'officer', { duty: true });
    await waitFor(() => expect(at(router)).toBe('/entry/new'));
    expect(screen.queryByText('A new version is ready.')).toBeNull();
    await router.navigate('/');
    expect(await screen.findByText('A new version is ready.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update' })).toBeInTheDocument();
  });

  it('is offered on the admin day screen', async () => {
    await renderAt('/admin', 'admin');
    expect(await screen.findByText('A new version is ready.')).toBeInTheDocument();
  });
});
