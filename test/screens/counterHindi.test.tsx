import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLanguage } from '@/i18n/language';
import { resetSyncForTests, syncScheduler } from '@/sync/syncScheduler';
import { renderApp } from '../helpers/counterEnv';
import { passEnv } from '../helpers/passEnv';
import { openTestDb } from '../helpers/testDb';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T08:30:00Z') }); // 14:00 IST
  vi.spyOn(syncScheduler, 'nudge').mockImplementation(() => {});
  await setLanguage('hi');
});
afterEach(() => {
  resetSyncForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const press = (role: 'button' | 'link' | 'radio', name: string | RegExp) => fireEvent.click(screen.getByRole(role, { name }));

it('a counter day in Hindi: start duty, "0 पास", save a pass, void it, "0 पास" again', async () => {
  const db = openTestDb();
  await passEnv(db);
  renderApp('/duty', { db });

  expect(await screen.findByRole('heading', { name: 'अभी ड्यूटी पर कौन है?' })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: /Rakesh Kumar/ }));
  fireEvent.click(await screen.findByRole('link', { name: 'वाहन पास' }));
  expect(await screen.findByRole('heading', { name: 'आज, 3 दिसंबर' })).toBeInTheDocument();
  expect(await screen.findByText('आज अभी तक कोई पास नहीं')).toBeInTheDocument();
  expect(within(screen.getByTestId('pass-shift-evening')).getByText('0 पास')).toBeInTheDocument();

  press('link', 'नया पास');
  fireEvent.click(await screen.findByRole('radio', { name: 'कार' }));
  await screen.findByTestId('pass-fee');
  await waitFor(() => expect(screen.getByRole('button', { name: 'पास सेव करें' })).toBeEnabled());
  press('button', 'पास सेव करें');
  expect(await screen.findByText('पास सेव हो गया: कार · ₹50')).toBeInTheDocument();
  press('button', 'वापस जाएं');

  const evening = await screen.findByTestId('pass-shift-evening');
  expect(within(evening).getByText('1 पास')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId(/^pass-row-/));
  fireEvent.click(await screen.findByRole('button', { name: 'पास रद्द करें' }));
  const dialog = await screen.findByRole('dialog', { name: 'यह पास रद्द करें?' });
  fireEvent.change(within(dialog).getByLabelText('रद्द करने का कारण'), { target: { value: 'दो बार दर्ज हो गया' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'पास रद्द करें' }));

  await waitFor(() => expect(within(screen.getByTestId('pass-shift-evening')).getByText('0 पास')).toBeInTheDocument());
  expect(within(screen.getByTestId(/^pass-row-/)).getByText('रद्द')).toBeInTheDocument();
});
