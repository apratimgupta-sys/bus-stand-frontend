import { act, render, screen, waitFor } from '@testing-library/react';
import i18n, { t } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '@/App';
import { REFRESH_TOKEN_KEY, ROLE_KEY } from '@/api/authRepo';
import { openDb } from '@/db/client';
import { initialLanguage, LANGUAGE_KEY, setLanguage, useLanguageStore } from '@/i18n/language';
import { useSessionStore } from '@/state/session';
import { syncScheduler } from '@/sync/syncScheduler';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const blockStorage = (method: 'getItem' | 'setItem') =>
  vi.spyOn(Storage.prototype, method).mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });

describe('initialLanguage', () => {
  it('is en when nothing is stored and the build sets no default', () => {
    expect(initialLanguage()).toBe('en');
  });

  it('is the stored choice', () => {
    localStorage.setItem(LANGUAGE_KEY, 'hi');
    expect(initialLanguage()).toBe('hi');
    vi.stubEnv('VITE_DEFAULT_LANGUAGE', 'hi');
    localStorage.setItem(LANGUAGE_KEY, 'en');
    expect(initialLanguage()).toBe('en');
  });

  it.each([
    ['', 'en'],
    ['hi', 'hi'],
    ['en', 'en'],
    ['fr', 'en'],
  ])('with a build default of "%s", nothing or an unknown value stored gives %s', (built, expected) => {
    vi.stubEnv('VITE_DEFAULT_LANGUAGE', built);
    expect(initialLanguage()).toBe(expected);
    localStorage.setItem(LANGUAGE_KEY, 'fr');
    expect(initialLanguage()).toBe(expected);
  });

  it('is the build default when storage cannot be read', () => {
    localStorage.setItem(LANGUAGE_KEY, 'en');
    blockStorage('getItem');
    vi.stubEnv('VITE_DEFAULT_LANGUAGE', 'hi');
    expect(initialLanguage()).toBe('hi');
  });
});

describe('setLanguage', () => {
  it('saves the choice and changes the text and the page language', async () => {
    await setLanguage('hi');
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe('hi');
    expect(document.documentElement.lang).toBe('hi');
    expect(useLanguageStore.getState().language).toBe('hi');
    expect(t('login.signIn')).toBe('साइन इन करें');
  });

  it('has the new text ready by the time the store changes', async () => {
    const seen: string[] = [];
    const stop = useLanguageStore.subscribe(() => seen.push(t('login.signIn')));
    await setLanguage('hi');
    stop();
    expect(seen).toEqual(['साइन इन करें']);
  });

  it('still changes the app when the choice cannot be saved', async () => {
    blockStorage('setItem');
    await setLanguage('hi');
    expect(document.documentElement.lang).toBe('hi');
    expect(useLanguageStore.getState().language).toBe('hi');
    expect(t('login.signIn')).toBe('साइन इन करें');
  });
});

describe('start', () => {
  afterEach(() => {
    vi.doUnmock('i18next');
    vi.useRealTimers();
  });

  it('has the stored language on the first read, with no timer to wait for', async () => {
    localStorage.setItem(LANGUAGE_KEY, 'hi');
    // An i18next that was never initialised, and timers that never run.
    const fresh = i18n.createInstance();
    vi.resetModules();
    vi.doMock('i18next', () => ({ default: fresh }));
    vi.useFakeTimers();
    await import('@/i18n');
    expect(fresh.t('login.signIn')).toBe('साइन इन करें');
    expect(document.documentElement.lang).toBe('hi');
  });
});

async function renderSignedIn(role: 'Officer' | 'Admin', path: string) {
  const db = openDb();
  await db.kv.bulkPut([
    { key: ROLE_KEY, value: role },
    { key: REFRESH_TOKEN_KEY, value: 'r' },
  ]);
  db.close();
  useSessionStore.setState({ state: 'signedOut', ready: false });
  window.history.replaceState(null, '', path);
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
  return render(<App />);
}

describe('switching in the running app', () => {
  afterEach(async () => {
    const db = openDb();
    await db.delete();
  });

  it('changes the visible text and keeps the address and query', async () => {
    await renderSignedIn('Admin', '/admin/passes?date=2026-12-08');
    expect(await screen.findByText('Tue, 8 Dec 2026')).toBeInTheDocument();

    await act(() => setLanguage('hi'));

    expect(await screen.findByText('मंगल, 8 दिसंबर 2026')).toBeInTheDocument();
    expect(screen.queryByText('Tue, 8 Dec 2026')).not.toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe('/admin/passes?date=2026-12-08');
  });

  it('does not close or reopen the local database', async () => {
    vi.spyOn(syncScheduler, 'start').mockImplementation(() => {});
    await renderSignedIn('Officer', '/duty');
    expect(await screen.findByRole('heading', { name: 'Who is on duty?' })).toBeInTheDocument();
    const opened = vi.spyOn(indexedDB, 'open');
    const closed = vi.spyOn(IDBDatabase.prototype, 'close');

    await act(() => setLanguage('hi'));
    await act(() => setLanguage('en'));

    expect(await screen.findByRole('heading', { name: 'Who is on duty?' })).toBeInTheDocument();
    expect(opened).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });

  it('does not restart syncing', async () => {
    const start = vi.spyOn(syncScheduler, 'start').mockImplementation(() => {});
    const stop = vi.spyOn(syncScheduler, 'stop').mockImplementation(() => {});
    await renderSignedIn('Officer', '/duty');
    expect(await screen.findByRole('heading', { name: 'Who is on duty?' })).toBeInTheDocument();
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));

    await act(() => setLanguage('hi'));

    expect(await screen.findByRole('heading', { name: 'अभी ड्यूटी पर कौन है?' })).toBeInTheDocument();
    expect(i18n.language).toBe('hi');
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });
});
