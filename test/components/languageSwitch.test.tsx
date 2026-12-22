import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '@/App';
import { openDb } from '@/db/client';
import en from '@/i18n/en.json';
import { LANGUAGE_KEY, setLanguage, useLanguageStore } from '@/i18n/language';
import { useSessionStore } from '@/state/session';
import { newAdminServer, renderAdmin, renderOfficer, setOnline, setViewport, useAdminClock } from '../helpers/adminEnv';
import { fakeAuth, renderApp } from '../helpers/counterEnv';
import type { FakeAdminServer } from '../helpers/fakeAdminServer';
import { BASE } from '../helpers/fakeAdminServer';
import { VT } from '../helpers/feeFixtures';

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
  vi.unstubAllGlobals();
  delete (navigator as { onLine?: boolean }).onLine;
});

const GROUP = 'भाषा / Language';
const group = () => screen.getByRole('group', { name: GROUP });
const option = (name: 'हिंदी' | 'English') => within(group()).getByRole('button', { name });
const loaded = () => screen.findByTestId(`fee-type-${VT.car}`);

function expectOptions(current: 'हिंदी' | 'English') {
  const [hi, english] = within(group()).getAllByRole('button');
  expect(hi).toHaveTextContent(/^हिंदी$/);
  expect(hi).toHaveAttribute('lang', 'hi');
  expect(english).toHaveTextContent(/^English$/);
  expect(english).toHaveAttribute('lang', 'en');
  expect(hi).toHaveAttribute('aria-pressed', String(current === 'हिंदी'));
  expect(english).toHaveAttribute('aria-pressed', String(current === 'English'));
}

describe('language switch', () => {
  it('always reads हिंदी and English, each in its own language, with the current one pressed', async () => {
    renderApp('/login', { session: 'signedOut', auth: fakeAuth() });
    await screen.findByRole('group', { name: GROUP });
    expectOptions('English');
  });

  it('keeps its labels and name in Hindi', async () => {
    await setLanguage('hi');
    renderApp('/login', { session: 'signedOut', auth: fakeAuth() });
    await screen.findByRole('group', { name: GROUP });
    expectOptions('हिंदी');
  });

  it('choosing हिंदी on the sign-in page turns the button into साइन इन करें', async () => {
    useSessionStore.setState({ state: 'signedOut', ready: false });
    window.history.replaceState(null, '', '/login');
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    render(<App />);
    await screen.findByRole('button', { name: en.login.signIn });

    await act(async () => fireEvent.click(option('हिंदी')));

    expect(await screen.findByRole('button', { name: 'साइन इन करें' })).toBeInTheDocument();
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe('hi');
    expectOptions('हिंदी');
    await openDb().delete();
  });

  it('cannot be changed while signing in', async () => {
    renderApp('/login', { session: 'signedOut', auth: fakeAuth({ login: vi.fn(() => new Promise<never>(() => {})) }) });
    fireEvent.change(await screen.findByLabelText(en.login.username), { target: { value: 'counter' } });
    fireEvent.change(screen.getByLabelText(en.login.password), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: en.login.signIn }));
    expect(option('हिंदी')).toBeDisabled();
    expect(option('English')).toBeDisabled();
  });

  it('is on the duty page', async () => {
    renderApp('/duty');
    expect(await screen.findByRole('group', { name: GROUP })).toBeInTheDocument();
  });

  it('is the first section in Settings for the admin', async () => {
    renderAdmin('/settings');
    await loaded();
    const sections = screen.getAllByRole('region');
    expect(sections[0]).toBe(screen.getByRole('region', { name: GROUP }));
    expect(within(sections[0]!).getByRole('heading', { name: GROUP })).toBeInTheDocument();
    expect(within(sections[0]!).getByRole('group', { name: GROUP })).toBeInTheDocument();
  });

  it('is the first section in Settings for the officer', async () => {
    await renderOfficer('/settings');
    await loaded();
    expect(screen.getAllByRole('region')[0]).toBe(screen.getByRole('region', { name: GROUP }));
    expectOptions('English');
  });

  it('is not on New pass', async () => {
    await renderOfficer('/pass/new');
    expect(await screen.findByRole('heading', { name: en.pass.newPass })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull();
  });

  it('works offline in Settings, where the fee controls are disabled', async () => {
    setOnline(false);
    renderAdmin('/settings');
    await loaded();
    expect(screen.getByRole('button', { name: `${en.settings.deactivate} Car` })).toBeDisabled();
    expect(option('हिंदी')).toBeEnabled();
    await act(async () => fireEvent.click(option('हिंदी')));
    expect(useLanguageStore.getState().language).toBe('hi');
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe('hi');
  });

  it('is there offline when the fee list cannot load', async () => {
    setOnline(false);
    server.state.offline = true;
    renderAdmin('/settings');
    await screen.findByRole('button', { name: en.admin.retry });
    expect(option('हिंदी')).toBeEnabled();
  });

  it('is disabled in Settings while a type is being deactivated', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    msw.use(
      http.put(`${BASE}/api/vehicle-types/:id/active`, async () => {
        await held;
        await delay(0);
        return new HttpResponse(null, { status: 404 });
      }),
    );
    renderAdmin('/settings');
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: `${en.settings.deactivate} Car` }));
    expect(option('हिंदी')).toBeDisabled();
    expect(option('English')).toBeDisabled();

    release();
    expect(await screen.findByText(en.settings.notFound)).toBeInTheDocument();
    await waitFor(() => expect(option('हिंदी')).toBeEnabled());
  });
});
