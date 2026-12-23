import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { setLanguage } from '@/i18n/language';
import { DUTY_OFFICER_KEY } from '@/db/kvKeys';
import { createOfficerRepo } from '@/repos/officerRepo';
import { createSyncScheduler, resetSyncForTests, syncScheduler, type SyncScheduler } from '@/sync/syncScheduler';
import { useSessionStore } from '@/state/session';
import { counterEnv, fakeAuth, pathOf, renderApp } from '../helpers/counterEnv';
import { openTestDb } from '../helpers/testDb';

const nudge = vi.spyOn(syncScheduler, 'nudge');

beforeEach(() => nudge.mockClear());
afterEach(() => resetSyncForTests());

async function seed(db: ReturnType<typeof openTestDb>, ...names: string[]) {
  const repo = createOfficerRepo(db);
  const rows = [];
  for (const n of names) rows.push(await repo.add(n));
  return rows;
}
const dutyId = async (db: ReturnType<typeof openTestDb>) => (await db.kv.get(DUTY_OFFICER_KEY))?.value;

describe('officer on duty', () => {
  it('counter_flow_redirects_to_picker_when_nobody_is_on_duty', async () => {
    const db = openTestDb();
    await seed(db, 'Rakesh Kumar');
    const { router } = renderApp('/', { db });
    expect(await screen.findByRole('heading', { name: en.duty.title })).toBeInTheDocument();
    expect(pathOf(router)).toBe('/duty');
  });

  it('opens the counter home straight away when an officer is already on duty', async () => {
    const db = openTestDb();
    await counterEnv(db);
    const { router } = renderApp('/', { db });
    expect(await screen.findByRole('link', { name: 'On duty: Rakesh Kumar' })).toBeInTheDocument();
    expect(pathOf(router)).toBe('/');
  });

  it('lists active officers by name and filters them with the search field', async () => {
    const db = openTestDb();
    const [, inactive] = await seed(db, 'Rakesh Kumar', 'Old Timer', 'Asha Devi');
    await db.officers.update(inactive!.id, { isActive: false });
    renderApp('/duty', { db });
    expect(await screen.findByRole('button', { name: 'Asha Devi' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rakesh Kumar' })).toBeInTheDocument();
    expect(screen.queryByText('Old Timer')).toBeNull();
    expect(screen.getByText('AD')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(en.duty.searchLabel), { target: { value: 'RAKE' } });
    expect(screen.queryByText('Asha Devi')).toBeNull();
    expect(screen.getByText('Rakesh Kumar')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(en.duty.searchLabel), { target: { value: 'zzz' } });
    expect(screen.getByText(en.duty.noMatches)).toBeInTheDocument();
  });

  it('choosing a name puts them on duty and opens Today', async () => {
    const db = openTestDb();
    const [, asha] = await seed(db, 'Rakesh Kumar', 'Asha Devi');
    const { router } = renderApp('/duty', { db });
    fireEvent.click(await screen.findByRole('button', { name: 'Asha Devi' }));
    expect(await screen.findByRole('link', { name: 'On duty: Asha Devi' })).toBeInTheDocument();
    expect(pathOf(router)).toBe('/');
    expect(await dutyId(db)).toBe(asha!.id);
  });

  it('tapping_header_name_reopens_picker', async () => {
    const db = openTestDb();
    await counterEnv(db);
    await seed(db, 'Asha Devi');
    const { router } = renderApp('/', { db });
    fireEvent.click(await screen.findByRole('link', { name: 'On duty: Rakesh Kumar' }));
    expect(await screen.findByRole('heading', { name: en.duty.title })).toBeInTheDocument();
    expect(pathOf(router)).toBe('/duty');
    fireEvent.click(await screen.findByRole('button', { name: 'Asha Devi' }));
    expect(await screen.findByRole('link', { name: 'On duty: Asha Devi' })).toBeInTheDocument();
    expect(pathOf(router)).toBe('/');
  });

  it('adding_a_name_that_exists_in_other_case_selects_the_existing_officer', async () => {
    const db = openTestDb();
    const [rakesh] = await seed(db, 'Rakesh Kumar');
    renderApp('/duty', { db });
    const before = await db.outbox.count();
    fireEvent.change(await screen.findByLabelText(en.duty.addLabel), { target: { value: '  RAKESH   kumar ' } });
    fireEvent.click(screen.getByRole('button', { name: en.duty.addButton }));
    expect(await screen.findByRole('link', { name: 'On duty: Rakesh Kumar' })).toBeInTheDocument();
    expect(await db.officers.count()).toBe(1);
    expect(await db.outbox.count()).toBe(before);
    expect(await dutyId(db)).toBe(rakesh!.id);
  });

  it('adding a new name queues exactly one outbox item, puts them on duty and nudges sync', async () => {
    const db = openTestDb();
    renderApp('/duty', { db });
    fireEvent.change(await screen.findByLabelText(en.duty.addLabel), { target: { value: 'Meena Singh' } });
    fireEvent.click(screen.getByRole('button', { name: en.duty.addButton }));
    expect(await screen.findByRole('link', { name: 'On duty: Meena Singh' })).toBeInTheDocument();
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe('officer');
    expect(nudge).toHaveBeenCalledTimes(1);
    const id = await dutyId(db);
    expect((await db.officers.get(id!))?.name).toBe('Meena Singh');
  });

  it('shows a validation error under the field for an empty or too long name and adds nothing', async () => {
    const db = openTestDb();
    renderApp('/duty', { db });
    const field = await screen.findByLabelText(en.duty.addLabel);
    const add = () => fireEvent.click(screen.getByRole('button', { name: en.duty.addButton }));

    fireEvent.change(field, { target: { value: '   ' } });
    add();
    expect(await screen.findByText(en.duty.errorNameEmpty)).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(field, { target: { value: 'x'.repeat(81) } });
    add();
    expect(await screen.findByText(en.duty.errorNameInvalid)).toBeInTheDocument();
    expect(screen.queryByText(en.duty.errorNameEmpty)).toBeNull();

    fireEvent.change(field, { target: { value: 'bad\u0000name' } });
    add();
    expect(await screen.findByText(en.duty.errorNameBadChar)).toBeInTheDocument();

    expect(await db.officers.count()).toBe(0);
    expect(nudge).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'Ok' } });
    expect(screen.queryByText(en.duty.errorNameBadChar)).toBeNull();
  });

  it('shows the picker when the stored duty officer was deactivated by a pull', async () => {
    const db = openTestDb();
    const env = await counterEnv(db);
    await seed(db, 'Asha Devi');
    await db.officers.update(env.officer.id, { isActive: false });
    const { router } = renderApp('/', { db });
    expect(await screen.findByRole('heading', { name: en.duty.title })).toBeInTheDocument();
    expect(pathOf(router)).toBe('/duty');
    const list = screen.getByRole('list', { name: en.duty.listLabel });
    expect(within(list).queryByText('Rakesh Kumar')).toBeNull();
    expect(await within(list).findByText('Asha Devi')).toBeInTheDocument();
  });

  it('re-adding an inactive name reactivates it, puts it on duty and queues a create under a new id', async () => {
    const db = openTestDb();
    const [o] = await seed(db, 'Rakesh Kumar');
    await db.officers.update(o!.id, { isActive: false });
    await db.outbox.clear();
    renderApp('/duty', { db });
    fireEvent.change(await screen.findByLabelText(en.duty.addLabel), { target: { value: 'rakesh KUMAR' } });
    fireEvent.click(screen.getByRole('button', { name: en.duty.addButton }));
    expect(await screen.findByRole('link', { name: 'On duty: Rakesh Kumar' })).toBeInTheDocument();
    const rows = await db.officers.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.isActive).toBe(true);
    expect(await dutyId(db)).toBe(o!.id);
    const items = await db.outbox.toArray();
    expect(items).toHaveLength(1);
    const payload = JSON.parse(items[0]!.payloadJson) as { id: string; name: string };
    expect(payload.id).not.toBe(o!.id);
    expect(payload.name).toBe('rakesh KUMAR');
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('lists names that a sync run brings in while the picker is open', async () => {
    const db = openTestDb();
    renderApp('/duty', { db });
    expect(await screen.findByRole('heading', { name: en.duty.title })).toBeInTheDocument();
    expect(screen.queryByText('Asha Devi')).toBeNull();
    await seed(db, 'Asha Devi'); // what the first pull after sign-in does
    const scheduler: SyncScheduler = createSyncScheduler({
      engine: { runOnce: async () => ({ kind: 'done', pushed: 0, merged: 0, rejected: 0, pulled: 0 }) },
      db,
    });
    await act(async () => {
      await scheduler.runNow('nudge');
    });
    expect(await screen.findByRole('button', { name: 'Asha Devi' })).toBeInTheDocument();
  });

  it('every control has a name: search, add field, buttons', async () => {
    const db = openTestDb();
    await seed(db, 'Rakesh Kumar');
    renderApp('/duty', { db });
    await screen.findByRole('button', { name: 'Rakesh Kumar' });
    expect(screen.getByRole('textbox', { name: en.duty.searchLabel })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: en.duty.addLabel })).toBeInTheDocument();
    for (const b of screen.getAllByRole('button')) expect(b).toHaveAccessibleName();
  });
});

describe('language switch on the picker', () => {
  it('is off while a name is being saved, so the remount cannot hide the result', async () => {
    const db = openTestDb();
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const officers = createOfficerRepo(db);
    await officers.add('Rakesh Kumar');
    const { services, router } = renderApp('/duty', { db });
    const { duty } = services;
    const set = duty.set.bind(duty);
    vi.spyOn(duty, 'set').mockImplementation(async (id) => {
      await held;
      return set(id);
    });
    const group = await screen.findByRole('group', { name: en.language.label });
    const choices = () => within(group).getAllByRole('button');
    for (const b of choices()) expect(b).toBeEnabled();

    fireEvent.change(screen.getByLabelText(en.duty.addLabel), { target: { value: 'Asha Devi' } });
    fireEvent.click(screen.getByRole('button', { name: en.duty.addButton }));
    await waitFor(() => expect(duty.set).toHaveBeenCalled());
    for (const b of choices()) expect(b).toBeDisabled();

    release();
    await waitFor(() => expect(pathOf(router)).toBe('/'));
  });
});

describe('sign out', () => {
  it('signs out straight away when nothing is waiting to upload', async () => {
    const auth = fakeAuth();
    const { router } = renderApp('/duty', { auth });
    fireEvent.click(await screen.findByRole('button', { name: en.duty.signOut }));
    await waitFor(() => expect(useSessionStore.getState().state).toBe('signedOut'));
    expect(auth.logout).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(pathOf(router)).toBe('/login'));
  });

  it('says that signing out failed, and stays signed in', async () => {
    const auth = fakeAuth({ logout: vi.fn(async () => Promise.reject(new Error('blocked'))) });
    const english = renderApp('/duty', { auth });
    fireEvent.click(await screen.findByRole('button', { name: en.duty.signOut }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign out. Try again.');
    expect(useSessionStore.getState().state).toBe('officer');
    english.unmount();
    await setLanguage('hi');
    renderApp('/duty', { auth });
    fireEvent.click(await screen.findByRole('button', { name: 'साइन आउट' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('साइन आउट नहीं हुआ। फिर कोशिश करें।');
  });

  it('asks first when entries are not uploaded, and keeps them on the device', async () => {
    const db = openTestDb();
    await seed(db, 'Rakesh Kumar');
    const auth = fakeAuth();
    renderApp('/duty', { db, auth });
    const pending = await db.outbox.count();
    expect(pending).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole('button', { name: en.duty.signOut }));

    const dialog = await screen.findByRole('dialog', { name: en.duty.signOutTitle });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent(
      pending === 1
        ? '1 entry is not uploaded yet. It stays on this device and uploads after the next counter sign-in.'
        : `${pending} entries are not uploaded yet. They stay on this device and upload after the next counter sign-in.`,
    );
    expect(auth.logout).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: en.duty.signOutCancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useSessionStore.getState().state).toBe('officer');

    fireEvent.click(screen.getByRole('button', { name: en.duty.signOut }));
    const again = await screen.findByRole('dialog');
    fireEvent.click(within(again).getByRole('button', { name: en.duty.signOut }));
    await waitFor(() => expect(useSessionStore.getState().state).toBe('signedOut'));
    expect(await db.outbox.count()).toBe(pending);
  });

  it('Escape closes the dialog without signing out', async () => {
    const db = openTestDb();
    await seed(db, 'Rakesh Kumar');
    const auth = fakeAuth();
    renderApp('/duty', { db, auth });
    fireEvent.click(await screen.findByRole('button', { name: en.duty.signOut }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(auth.logout).not.toHaveBeenCalled();
  });
});
