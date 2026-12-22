import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { counterEnv, pathOf, renderApp } from '../helpers/counterEnv';
import { doubleClick } from '../helpers/doubleClick';
import { holdNavigation } from '../helpers/holdNavigation';
import { openTestDb } from '../helpers/testDb';

const nudge = vi.spyOn(syncScheduler, 'nudge');
const NOW = '2026-12-03T08:30:00Z'; // 14:00 IST, 3 Dec

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  nudge.mockReset();
  nudge.mockImplementation(() => {});
});
afterEach(() => {
  resetSyncForTests();
  vi.useRealTimers();
});

const saveBtn = () => screen.getByRole('button', { name: en.entry.save });
const nextBtn = () => screen.getByRole('button', { name: en.entry.saveNext });
const ticketsField = () => screen.getByLabelText(en.entry.ticketsLabel) as HTMLInputElement;
const amountField = () => screen.getByLabelText(en.entry.amountLabel) as HTMLInputElement;
const busField = () => screen.getByLabelText(en.entry.busLabel) as HTMLInputElement;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

async function open() {
  const db = openTestDb();
  const env = await counterEnv(db);
  const app = renderApp('/entry/new', { db });
  await screen.findByRole('heading', { name: en.entry.newTitle });
  return { ...app, db, env };
}
async function pickBus(typed: string, reg: string) {
  type(busField(), typed);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(reg) }));
}
const fill = async (tickets: string, amount: string) => {
  await pickBus('jh01', 'JH01AB1234');
  type(ticketsField(), tickets);
  type(amountField(), amount);
};

describe('New entry', () => {
  it('shows the officer and time under the title, and the offline helper', async () => {
    await open();
    expect(screen.getByText('Rakesh Kumar · 3 Dec, 14:00')).toBeInTheDocument();
    expect(screen.getByText(en.entry.helper)).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
    expect(nextBtn()).toBeDisabled();
  });

  it('saves offline, queues one create, nudges the sync and returns to Today with the totals', async () => {
    const { db, env, router } = await open();
    await fill('42', '12600');
    expect(saveBtn()).toBeEnabled();
    fireEvent.click(saveBtn());

    await waitFor(() => expect(pathOf(router)).toBe('/'));
    expect(within(await screen.findByTestId('total-entries')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('total-tickets')).getByText('42')).toBeInTheDocument();
    expect(within(screen.getByTestId('total-collected')).getByText('₹ 12,600.00')).toBeInTheDocument();
    const saved = await db.entries.toArray();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ busId: env.inter.id, officerId: env.officer.id, tickets: 42, amountPaise: 1260000, syncState: 'pending' });
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryCreate')).toHaveLength(1);
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('double tap saves once', async () => {
    const { db, router } = await open();
    await fill('42', '100');
    const outboxBefore = (await db.outbox.toArray()).filter((r) => r.kind === 'entryCreate').length;
    await doubleClick(saveBtn());
    await waitFor(() => expect(pathOf(router)).toBe('/'));
    expect(await db.entries.count()).toBe(1);
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryCreate')).toHaveLength(outboxBefore + 1);
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('a second tap after Save stored the entry, while the screen is still leaving, saves nothing', async () => {
    const { db, router, container } = await open();
    await fill('42', '100');
    const nav = holdNavigation(router);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(nav.held).toHaveLength(1));
    expect(await db.entries.count()).toBe(1);

    // The form is still on screen: a tap (or Enter) must not store a second entry.
    expect(saveBtn()).toBeDisabled();
    fireEvent.submit(container.querySelector('form')!);
    fireEvent.click(saveBtn());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(await db.entries.count()).toBe(1);
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryCreate')).toHaveLength(1);
    expect(nudge).toHaveBeenCalledTimes(1);

    await nav.release();
    expect(pathOf(router)).toBe('/');
  });

  it('a failed save releases the guard: Save works again', async () => {
    const { db, env, router } = await open();
    await fill('42', '100');
    const bus = (await db.buses.get(env.inter.id))!;
    await db.buses.delete(bus.id); // the store refuses the entry once
    fireEvent.click(saveBtn());
    expect(await screen.findByText(en.entry.saveFailed)).toBeInTheDocument();
    expect(await db.entries.count()).toBe(0);
    await db.buses.put(bus);
    expect(saveBtn()).toBeEnabled();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(pathOf(router)).toBe('/'));
    expect(await db.entries.count()).toBe(1);
  });

  it('double tap on Save & next saves once', async () => {
    const { db } = await open();
    await fill('42', '100');
    await doubleClick(nextBtn());
    await waitFor(() => expect(ticketsField().value).toBe(''));
    expect(await db.entries.count()).toBe(1);
    expect((await db.outbox.toArray()).filter((r) => r.kind === 'entryCreate')).toHaveLength(1);
  });

  it('Save & next clears the form, says it saved, and stays', async () => {
    const { db, router } = await open();
    await fill('10', '1500.50');
    fireEvent.click(nextBtn());
    await waitFor(() => expect(ticketsField().value).toBe(''));
    expect(pathOf(router)).toBe('/entry/new');
    expect(amountField().value).toBe('');
    expect(busField().value).toBe('');
    expect(screen.getByRole('status')).toHaveTextContent(en.entry.savedNext);
    expect(saveBtn()).toBeDisabled();
    expect((await db.entries.toArray())[0]?.amountPaise).toBe(150050);
    expect(nudge).toHaveBeenCalledTimes(1);
    type(ticketsField(), '1');
    expect(screen.queryByText(en.entry.savedNext)).toBeNull();
  });

  it('126,50 is refused, never saved as ₹12,650', async () => {
    const { db } = await open();
    await fill('5', '126,50');
    expect(screen.getByRole('alert')).toHaveTextContent(en.entry.errAmountInvalid);
    expect(amountField()).toHaveAttribute('aria-invalid', 'true');
    expect(amountField()).toHaveAccessibleDescription(en.entry.errAmountInvalid);
    expect(screen.queryByText(/Will be saved as/)).toBeNull();
    expect(saveBtn()).toBeDisabled();
    expect(nextBtn()).toBeDisabled();
    fireEvent.submit(saveBtn().closest('form')!); // Enter in a field
    await act(async () => {});
    expect(await db.entries.count()).toBe(0);
    expect(amountField().value).toBe('126,50'); // the typed text is kept
  });

  it('1,26,500 saves 12650000 paise and the preview says so', async () => {
    const { db } = await open();
    await fill('5', '1,26,500');
    expect(screen.getByText('Will be saved as ₹ 1,26,500.00')).toBeInTheDocument();
    expect(amountField().value).toBe('1,26,500');
    expect(saveBtn()).toBeEnabled();
    fireEvent.click(saveBtn());
    await waitFor(async () => expect((await db.entries.toArray())[0]?.amountPaise).toBe(12650000));
  });

  it('126.505 shows "Amount can have at most 2 decimals" and disables Save', async () => {
    await open();
    await fill('5', '126.505');
    expect(screen.getByRole('alert')).toHaveTextContent('Amount can have at most 2 decimals');
    expect(saveBtn()).toBeDisabled();
    type(amountField(), '126.50');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveBtn()).toBeEnabled();
  });

  it('empty tickets disables Save', async () => {
    await open();
    await pickBus('jh01', 'JH01AB1234');
    type(amountField(), '100');
    expect(saveBtn()).toBeDisabled();
    type(ticketsField(), '1');
    expect(saveBtn()).toBeEnabled();
  });

  it('shows errors for tickets and amount over the limits', async () => {
    await open();
    await fill('10001', '100000001');
    expect(screen.getByText('Tickets can be at most 10,000')).toBeInTheDocument();
    expect(screen.getByText('Amount can be at most ₹ 10,00,00,000.00')).toBeInTheDocument();
    expect(ticketsField()).toHaveAttribute('aria-invalid', 'true');
    expect(saveBtn()).toBeDisabled();
    type(ticketsField(), '10000');
    type(amountField(), '100000000');
    expect(saveBtn()).toBeEnabled();
  });

  it('keeps Save disabled until a bus is chosen', async () => {
    await open();
    type(ticketsField(), '5');
    type(amountField(), '100');
    expect(saveBtn()).toBeDisabled();
  });

  it('bus search matches ignoring spaces and case', async () => {
    await open();
    type(busField(), 'jh 01 ab');
    expect(await screen.findByRole('button', { name: /JH01AB1234/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /JH05C7781/ })).toBeNull());
  });

  it('marks the chosen bus (check mark and aria-pressed) and lets the officer change it', async () => {
    await open();
    type(busField(), 'jh0');
    fireEvent.click(await screen.findByRole('button', { name: /JH05C7781/ }));
    const chosen = await screen.findByRole('button', { name: /JH05C7781/ });
    expect(chosen).toHaveAttribute('aria-pressed', 'true');
    expect(within(chosen).getByRole('img', { name: en.entry.selected })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /JH01AB1234/ })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: /JH01AB1234/ }));
    expect(screen.getByRole('button', { name: /JH01AB1234/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('retyping the registration drops the choice until a bus is picked again', async () => {
    const { db, env } = await open();
    await fill('5', '100');
    expect(saveBtn()).toBeEnabled();
    type(busField(), 'JH05');
    expect(saveBtn()).toBeDisabled();
    expect(nextBtn()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(en.entry.pickBus);
    fireEvent.click(await screen.findByRole('button', { name: /JH05C7781/ }));
    expect(screen.queryByText(en.entry.pickBus)).toBeNull();
    fireEvent.click(saveBtn());
    await waitFor(async () => expect(await db.entries.count()).toBe(1));
    expect((await db.entries.toArray())[0]?.busId).toBe(env.intra.id);
  });

  it('keeps the chosen bus when the typed text has the same registration key', async () => {
    await open();
    await fill('5', '100');
    type(busField(), 'jh 01 ab-1234');
    expect(saveBtn()).toBeEnabled();
    expect(screen.queryByText(en.entry.pickBus)).toBeNull();
  });

  it('the back link returns to Today', async () => {
    const { router } = await open();
    fireEvent.click(screen.getByRole('link', { name: en.entry.back }));
    await waitFor(() => expect(pathOf(router)).toBe('/'));
  });

  it('every button, link and field has an accessible name', async () => {
    await open();
    type(busField(), 'jh');
    await screen.findByRole('button', { name: /JH01AB1234/ });
    for (const el of [...screen.getAllByRole('button'), ...screen.getAllByRole('link'), ...screen.getAllByRole('textbox')]) {
      expect(el).toHaveAccessibleName();
    }
  });
});
