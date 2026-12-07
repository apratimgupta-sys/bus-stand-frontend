import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError, type Role } from '@/api/apiClient';
import type { AuthRepo } from '@/api/authRepo';
import en from '@/i18n/en.json';
import { useSessionStore } from '@/state/session';
import { counterEnv, fakeAuth, pathOf, renderApp } from '../helpers/counterEnv';

type Login = AuthRepo['login'];

function renderLogin(login: Login, session: 'signedOut' | 'expired' = 'signedOut') {
  return renderApp('/login', { session, auth: fakeAuth({ login }) });
}

async function signIn(user = 'counter', pass = 'secret') {
  fireEvent.change(screen.getByLabelText(en.login.username), { target: { value: user } });
  fireEvent.change(screen.getByLabelText(en.login.password), { target: { value: pass } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: en.login.signIn }));
  });
}

beforeEach(() => useSessionStore.setState({ state: 'signedOut', ready: true }));

describe('login screen', () => {
  it('shows the static content from en.json', async () => {
    renderLogin(vi.fn());
    for (const s of [en.login.org, en.login.title, en.login.subtitle, en.login.offlineInfo, en.login.version]) {
      expect(await screen.findByText(s)).toBeInTheDocument();
    }
    expect(screen.getByRole('heading', { name: en.login.title })).toBeInTheDocument();
    expect(screen.getByLabelText(en.login.username)).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText(en.login.password)).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText(en.login.password)).toHaveAttribute('autocomplete', 'current-password');
  });

  it('wrong_password_shows_error_text', async () => {
    const login = vi.fn().mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Bad credentials'));
    renderLogin(login);
    await signIn('counter', 'nope');
    expect(login).toHaveBeenCalledWith('counter', 'nope');
    expect(await screen.findByText('Username or password is incorrect')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Username or password is incorrect');
  });

  it('shows the rate-limit message', async () => {
    renderLogin(vi.fn().mockRejectedValue(new ApiError(429, 'RATE_LIMITED', '')));
    await signIn();
    expect(await screen.findByText('Too many attempts. Wait a minute and try again.')).toBeInTheDocument();
  });

  it('shows the offline message', async () => {
    renderLogin(vi.fn().mockRejectedValue(new NetworkError()));
    await signIn();
    expect(await screen.findByText('No internet. Sign in needs a connection the first time.')).toBeInTheDocument();
  });

  describe('a sleeping server (timeout while online)', () => {
    afterEach(() => {
      delete (navigator as unknown as { onLine?: boolean }).onLine;
    });

    it('says the server is starting up and signs in on its own when the second try answers', async () => {
      let release!: (r: Role) => void;
      const login = vi
        .fn()
        .mockRejectedValueOnce(new NetworkError('timed out', true))
        .mockReturnValueOnce(new Promise<Role>((r) => (release = r)));
      renderLogin(login);
      await signIn();
      expect(await screen.findByText(en.login.serverStarting)).toBeInTheDocument();
      expect(screen.queryByText(en.login.errorOffline)).toBeNull();
      expect(screen.getByRole('button', { name: en.login.signingIn })).toBeDisabled();
      await waitFor(() => expect(login).toHaveBeenCalledTimes(2)); // no tap needed
      await act(async () => release('Officer'));
    });

    it('tries 3 times in all, then says it is still starting (not "No internet")', async () => {
      const login = vi.fn().mockRejectedValue(new NetworkError('timed out', true));
      renderLogin(login);
      await signIn();
      expect(await screen.findByText(en.login.errorStillStarting)).toBeInTheDocument();
      expect(login).toHaveBeenCalledTimes(3);
      expect(screen.queryByText(en.login.serverStarting)).toBeNull();
      expect(screen.queryByText(en.login.errorOffline)).toBeNull();
      expect(screen.getByRole('button', { name: en.login.signIn })).toBeEnabled();
    });

    it('a timeout while the browser is offline is "No internet" and is not retried', async () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      const login = vi.fn().mockRejectedValue(new NetworkError('timed out', true));
      renderLogin(login);
      await signIn();
      expect(await screen.findByText(en.login.errorOffline)).toBeInTheDocument();
      expect(login).toHaveBeenCalledTimes(1);
    });

    it('a plain network failure is not retried', async () => {
      const login = vi.fn().mockRejectedValue(new NetworkError());
      renderLogin(login);
      await signIn();
      expect(await screen.findByText(en.login.errorOffline)).toBeInTheDocument();
      expect(login).toHaveBeenCalledTimes(1);
    });
  });

  it('shows a generic message for anything else', async () => {
    renderLogin(vi.fn().mockRejectedValue(new ApiError(500, 'INTERNAL', '')));
    await signIn();
    expect(await screen.findByText(en.login.errorGeneric)).toBeInTheDocument();
  });

  it('disables the button while signing in and clears the old error', async () => {
    let resolve!: (r: Role) => void;
    const login = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', ''))
      .mockReturnValueOnce(new Promise<Role>((r) => (resolve = r)));
    renderLogin(login);
    await signIn();
    expect(await screen.findByText(en.login.errorWrongCredentials)).toBeInTheDocument();

    await signIn();
    expect(screen.queryByText(en.login.errorWrongCredentials)).toBeNull();
    expect(screen.getByRole('button', { name: en.login.signingIn })).toBeDisabled();
    await act(async () => resolve('Officer'));
  });

  it('keeps the button disabled until both fields are filled', () => {
    renderLogin(vi.fn());
    expect(screen.getByRole('button', { name: en.login.signIn })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(en.login.username), { target: { value: 'counter' } });
    expect(screen.getByRole('button', { name: en.login.signIn })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(en.login.password), { target: { value: 'x' } });
    expect(screen.getByRole('button', { name: en.login.signIn })).toBeEnabled();
  });

  it('signing in as an officer with nobody on duty lands on /duty', async () => {
    const login = vi.fn(async () => {
      useSessionStore.setState({ state: 'officer', ready: true });
      return 'Officer' as Role;
    });
    const { router } = renderLogin(login);
    await signIn();
    await waitFor(() => expect(pathOf(router)).toBe('/duty'));
    expect(await screen.findByRole('heading', { name: en.duty.title })).toBeInTheDocument();
  });

  it('signing in as an admin lands on /admin', async () => {
    const login = vi.fn(async () => {
      useSessionStore.setState({ state: 'admin', ready: true });
      return 'Admin' as Role;
    });
    const { router } = renderLogin(login);
    await signIn();
    await waitFor(() => expect(pathOf(router)).toBe('/admin'));
  });

  it('an officer who is signed in already, with someone on duty, goes straight to Today', async () => {
    const { openTestDb } = await import('../helpers/testDb');
    const db = openTestDb();
    await counterEnv(db);
    const { router } = renderApp('/login', { session: 'officer', db });
    await waitFor(() => expect(pathOf(router)).toBe('/'));
  });

  it('tells an expired session to sign in again', () => {
    renderLogin(vi.fn(), 'expired');
    expect(screen.getByText('Session expired — sign in again. Unsynced entries are kept.')).toBeInTheDocument();
  });

  it('shows no expired notice on a plain signed-out visit', () => {
    renderLogin(vi.fn());
    expect(screen.queryByText(en.login.expired)).toBeNull();
  });
});
