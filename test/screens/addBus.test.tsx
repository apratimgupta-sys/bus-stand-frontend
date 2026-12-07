import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { counterEnv, pathOf, renderApp } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
import { openTestDb } from '../helpers/testDb';

const nudge = vi.spyOn(syncScheduler, 'nudge');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T08:30:00Z') });
  nudge.mockReset();
  nudge.mockImplementation(() => {});
});
afterEach(() => {
  resetSyncForTests();
  vi.useRealTimers();
});

const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const busKinds = async (db: ReturnType<typeof openTestDb>) => (await db.outbox.toArray()).filter((r) => r.kind === 'bus').length;

async function openSheet(typed = '') {
  const db = openTestDb();
  await counterEnv(db);
  const app = renderApp('/entry/new', { db });
  const field = await screen.findByLabelText(en.entry.busLabel);
  type(field, typed);
  fireEvent.click(await screen.findByRole('button', { name: en.entry.addBus }));
  const dialog = await screen.findByRole('dialog', { name: en.bus.title });
  return { ...app, db, dialog };
}

describe('Add bus sheet on New entry', () => {
  it('"Add a new bus" opens the sheet prefilled with the typed text', async () => {
    await openSheet('JH09ZZ9999');
    expect(screen.getByLabelText(en.bus.regLabel)).toHaveValue('JH09ZZ9999');
    expect(screen.getByText('Will be saved as JH09ZZ9999')).toBeInTheDocument();
    expect(screen.getByText(en.bus.helper)).toBeInTheDocument();
  });

  it('an unknown registration says no bus matches, then offers Add a new bus', async () => {
    const db = openTestDb();
    await counterEnv(db);
    renderApp('/entry/new', { db });
    type(await screen.findByLabelText(en.entry.busLabel), 'JH09ZZ9999');
    expect(await screen.findByText(en.entry.noMatches)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.entry.addBus })).toBeInTheDocument();
  });

  it('previews the key, adds the bus, and returns with it selected, keeping the other fields', async () => {
    const { db } = await openSheet();
    type(screen.getByLabelText(en.bus.regLabel), 'jh 09-zz 1234');
    expect(screen.getByText('Will be saved as JH09ZZ1234')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.bus.add })).toBeDisabled(); // no route type yet
    fireEvent.click(screen.getByRole('radio', { name: en.bus.interstate }));
    expect(screen.getByRole('radio', { name: en.bus.interstate })).toBeChecked();
    const before = await busKinds(db);
    fireEvent.click(screen.getByRole('button', { name: en.bus.add }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await busKinds(db)).toBe(before + 1);
    expect(nudge).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(en.entry.busLabel)).toHaveValue('JH09ZZ1234');
    expect(await screen.findByRole('button', { name: /JH09ZZ1234/ })).toHaveAttribute('aria-pressed', 'true');
    type(screen.getByLabelText(en.entry.ticketsLabel), '3');
    type(screen.getByLabelText(en.entry.amountLabel), '90');
    fireEvent.click(screen.getByRole('button', { name: en.entry.save }));
    await waitFor(async () => expect(await db.entries.count()).toBe(1));
    expect((await db.entries.toArray())[0]?.regNoSnapshot).toBe('JH09ZZ1234');
  });

  it('a duplicate shows a notice and Use that bus selects the existing one without queuing', async () => {
    const { db } = await openSheet();
    type(screen.getByLabelText(en.bus.regLabel), 'jh01 ab-1234');
    expect(await screen.findByText('JH01AB1234 is already in the list.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.bus.add })).toBeDisabled();
    const before = await db.outbox.count();
    fireEvent.click(screen.getByRole('button', { name: en.bus.useThat }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('button', { name: /JH01AB1234/ })).toHaveAttribute('aria-pressed', 'true');
    expect(await db.outbox.count()).toBe(before);
    expect(nudge).not.toHaveBeenCalled();
  });

  it('double tap on Add bus adds once', async () => {
    const { db } = await openSheet();
    type(screen.getByLabelText(en.bus.regLabel), 'JH09ZZ1234');
    fireEvent.click(screen.getByRole('radio', { name: en.bus.interstate }));
    const before = await busKinds(db);
    await doubleClick(screen.getByRole('button', { name: en.bus.add }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await busKinds(db)).toBe(before + 1);
  });

  it('Cancel and Escape close the sheet without adding anything', async () => {
    const { db } = await openSheet('JH77');
    const before = await db.outbox.count();
    fireEvent.click(screen.getByRole('button', { name: en.bus.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: en.entry.addBus }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await db.outbox.count()).toBe(before);
  });

  it('refuses a registration over 20 characters with the phone message', async () => {
    await openSheet();
    type(screen.getByLabelText(en.bus.regLabel), 'JH09ZZ1234JH09ZZ1234X');
    fireEvent.click(screen.getByRole('radio', { name: en.bus.intrastate }));
    fireEvent.click(screen.getByRole('button', { name: en.bus.add }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.bus.errReg);
  });
});

describe('/bus/new route', () => {
  it('opens the sheet prefilled from ?reg= and returns to New entry with the bus selected', async () => {
    const db = openTestDb();
    await counterEnv(db);
    const { router } = renderApp('/bus/new?reg=jh09zz1234', { db });
    const reg = await screen.findByLabelText(en.bus.regLabel);
    expect(reg).toHaveValue('jh09zz1234');
    fireEvent.click(screen.getByRole('radio', { name: en.bus.intrastate }));
    fireEvent.click(screen.getByRole('button', { name: en.bus.add }));
    await waitFor(() => expect(pathOf(router)).toBe('/entry/new'));
    expect(await screen.findByLabelText(en.entry.busLabel)).toHaveValue('JH09ZZ1234');
    expect(await screen.findByRole('button', { name: /JH09ZZ1234/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Cancel returns to New entry', async () => {
    const db = openTestDb();
    await counterEnv(db);
    const { router } = renderApp('/bus/new', { db });
    fireEvent.click(await screen.findByRole('button', { name: en.bus.cancel }));
    await waitFor(() => expect(pathOf(router)).toBe('/entry/new'));
  });
});
