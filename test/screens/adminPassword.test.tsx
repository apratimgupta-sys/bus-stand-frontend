import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, delay, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import hi from '@/i18n/hi.json';
import { useSessionStore } from '@/state/session';
import { newAdminServer, renderAdmin, setViewport, useAdminClock } from '../helpers/adminEnv';
import { pathOf } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
import type { FakeAdminServer } from '../helpers/fakeAdminServer';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

let server: FakeAdminServer;
beforeEach(() => {
  useAdminClock();
  setViewport(390);
  server = newAdminServer();
  msw.use(...server.handlers);
});
afterEach(() => {
  msw.resetHandlers();
  vi.useRealTimers();
  useSessionStore.setState({ passwordChanged: false });
});

const a = en.admin;
const w = a.adminPassword;
const button = (name: string) => screen.getByRole('button', { name });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const puts = () => server.callsTo('PUT', '/api/admin/admin-password');

async function open() {
  const view = renderAdmin('/admin/manage/password');
  await screen.findByRole('heading', { name: w.title });
  return view;
}
function fill(current: string, next: string, again = next) {
  type(w.currentLabel, current);
  type(w.newLabel, next);
  type(w.confirmLabel, again);
}
async function change() {
  fireEvent.click(button(w.save));
  await doubleClick(within(await screen.findByRole('dialog', { name: w.confirmTitle })).getByRole('button', { name: w.confirmAction }));
}

describe('admin password', () => {
  it('needs the current password, 8 characters, a matching confirmation and a different password before it asks', async () => {
    await open();
    for (const label of [w.currentLabel, w.newLabel, w.confirmLabel]) expect(screen.getByLabelText(label)).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText(w.currentLabel)).toHaveAttribute('autocomplete', 'current-password');
    const cases: [string, string, string, string][] = [
      ['', 'admin-new-1', 'admin-new-1', w.currentMissing],
      ['admin-old-1', 'short', 'short', 'Use at least 8 characters.'],
      ['admin-old-1', '         ', '         ', 'Use at least 8 characters.'],
      ['admin-old-1', 'admin-new-1', 'admin-new-2', a.password.mismatch],
      ['admin-old-1', 'admin-old-1', 'admin-old-1', w.same],
    ];
    for (const [current, next, again, text] of cases) {
      fill(current, next, again);
      fireEvent.click(button(w.save));
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    expect(puts()).toHaveLength(0);
  });

  it('asks first, then signs this device out and says so on the sign-in screen, once', async () => {
    const { router, auth } = await open();
    fill('admin-old-1', 'admin-new-1');
    fireEvent.click(button(w.save));
    expect(await screen.findByRole('dialog', { name: w.confirmTitle })).toHaveTextContent(w.confirmBody);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: a.manage.cancel }));
    expect(puts()).toHaveLength(0);

    await change();
    await waitFor(() => expect(pathOf(router)).toBe('/login'));
    expect(screen.getByRole('status')).toHaveTextContent(en.login.passwordChanged);
    expect(screen.queryByText(en.login.expired)).toBeNull();
    expect(puts()).toHaveLength(1);
    expect(puts()[0]?.body).toEqual({ currentPassword: 'admin-old-1', newPassword: 'admin-new-1' });
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(server.callsTo('PUT', '/api/admin/officer-password')).toHaveLength(0); // the counter is left alone
  });

  it('a wrong current password keeps the admin signed in and the fields filled', async () => {
    const { router, auth } = await open();
    fill('not-it', 'admin-new-1');
    await change();
    expect(await screen.findByRole('alert')).toHaveTextContent(w.wrong);
    expect(pathOf(router)).toBe('/admin/manage/password');
    expect(auth.logout).not.toHaveBeenCalled();
    expect(useSessionStore.getState().passwordChanged).toBe(false);
    expect(screen.getByLabelText(w.newLabel)).toHaveValue('admin-new-1');
    type(w.currentLabel, 'admin-old-1');
    expect(screen.queryByRole('alert')).toBeNull();
    await change();
    await waitFor(() => expect(pathOf(router)).toBe('/login'));
  });

  it('says to wait after too many wrong passwords', async () => {
    msw.use(http.put('*/api/admin/admin-password', () => HttpResponse.json({ code: 'RATE_LIMITED' }, { status: 429 })));
    await open();
    fill('not-it', 'admin-new-1');
    await change();
    expect(await screen.findByRole('alert')).toHaveTextContent(en.login.errorRateLimited);
  });

  it('when the answer is lost after the change was made, Retry says that the new password may already work', async () => {
    await open();
    fill('admin-old-1', 'admin-new-1');
    msw.use(
      http.put('*/api/admin/admin-password', async () => {
        server.state.adminPassword = 'admin-new-1'; // made, but the answer never arrives
        await delay(1);
        return HttpResponse.error();
      }, { once: true }),
    );
    await change();
    await screen.findByText(a.needsInternet);
    fireEvent.click(button(a.retry));
    expect(await screen.findByRole('alert')).toHaveTextContent(w.maybeChanged);
  });

  it('says what to do when this device cannot clear its session', async () => {
    const { auth } = await open();
    vi.mocked(auth.logout).mockRejectedValueOnce(new Error('disk'));
    fill('admin-old-1', 'admin-new-1');
    await change();
    expect(await screen.findByRole('alert')).toHaveTextContent(w.maybeChanged);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has Hindi for every text', () => {
    expect(Object.keys(hi.admin.adminPassword)).toEqual(Object.keys(w));
  });
});
