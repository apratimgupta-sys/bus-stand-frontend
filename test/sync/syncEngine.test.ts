import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApiClient } from '@/api/apiClient';
import { createAuthRepo, REFRESH_TOKEN_KEY, ROLE_KEY } from '@/api/authRepo';
import { BusType } from '@/core/busType';
import { DUTY_OFFICER_KEY, SERVER_CLOCK_OFFSET_KEY } from '@/db/kvKeys';
import type { Entry } from '@/db/schema';
import { createBusRepo } from '@/repos/busRepo';
import { createEntryRepo } from '@/repos/entryRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { useSessionStore } from '@/state/session';
import { createOutbox } from '@/sync/outbox';
import { applyPushResults, buildPushRequest, createSyncEngine, ingestPull, normaliseInstant } from '@/sync/syncEngine';
import type { PullResponse, ServerEntry } from '@/sync/types';
import { BASE, createFakeSyncServer, fakeLockManager, setNavigatorLocks } from '../helpers/fakeSyncServer';
import { fakeClock, openTestDb, pending } from '../helpers/testDb';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

// 2026-12-03 10:00 IST
const NOW = '2026-12-03T04:30:00Z';
const TODAY = '2026-12-03';

const restores: (() => void)[] = [];
afterEach(() => {
  msw.resetHandlers();
  for (const r of restores.splice(0)) r();
});

/** Makes navigator.onLine read `value` until the test ends. */
function setOnLine(get: () => boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get });
  restores.push(() => {
    delete (navigator as unknown as { onLine?: boolean }).onLine;
  });
}

async function setup(startIso = NOW, businessDate = TODAY) {
  const db = openTestDb();
  const clock = fakeClock(startIso);
  useSessionStore.setState({ state: 'signedOut', ready: true });
  const fake = createFakeSyncServer({ businessDate });
  msw.use(...fake.handlers);
  const auth = createAuthRepo(db, { baseUrl: BASE });
  await auth.login('counter', 'right'); // access-1 in memory, officer session
  const engine = createSyncEngine({
    db,
    api: auth.api,
    deviceId: auth.deviceId,
    now: clock.now,
    isOnline: async () => true,
  });
  return {
    db,
    clock,
    auth,
    fake,
    engine,
    buses: createBusRepo(db, clock.now),
    officers: createOfficerRepo(db, clock.now),
    entries: createEntryRepo(db, clock.now),
    outbox: createOutbox(db, clock.now),
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

const entryRow = (c: Ctx, id: string) => c.db.entries.get(id);
const allBuses = (c: Ctx) => c.db.buses.toArray();
const pendingRows = (c: Ctx) => pending(c.db);
const payloadsOf = async (c: Ctx) => (await pendingRows(c)).map((r) => JSON.parse(r.payloadJson) as Record<string, unknown>);
const kvValue = async (c: Ctx, key: string) => (await c.db.kv.get(key))?.value;

async function basics(c: Ctx) {
  const off = await c.officers.add('Rakesh Kumar');
  const bus = await c.buses.add('JH 01 AB 1234', BusType.Interstate);
  return { off, bus };
}

describe('syncEngine', () => {
  it('pending_items_are_pushed_and_marked_synced', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e1 = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    const e2 = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 10, amountPaise: 300_000 });
    await c.entries.update(e2.id, { tickets: 12 }, off.id);
    await c.entries.voidEntry(e1.id, 'Entered twice', off.id);
    const opIds = (await pendingRows(c)).filter((r) => r.kind === 'entryUpdate' || r.kind === 'entryVoid').map((r) => r.id);

    const outcome = await c.engine.runOnce();

    expect(outcome).toEqual({ kind: 'done', pushed: 6, merged: 0, rejected: 0, pulled: 2 });
    expect(await pendingRows(c)).toEqual([]);
    expect(c.fake.state.pushes).toHaveLength(1);
    const body = c.fake.state.pushes[0]!;
    expect(body.deviceId).toBe(await c.auth.deviceId());
    expect(body.officers).toEqual([{ id: off.id, name: 'Rakesh Kumar', createdAt: off.createdAt }]);
    expect(body.buses).toEqual([{ id: bus.id, regNo: 'JH 01 AB 1234', busType: 2, createdAt: bus.createdAt }]);
    expect(body.entries.map((e) => (e as { op: string }).op)).toEqual(['create', 'create', 'update', 'void']);
    expect(body.entries.slice(2).map((e) => (e as { opId: string }).opId)).toEqual(opIds);

    expect(c.fake.state.entries.get(e1.id)).toMatchObject({ isVoided: true, voidReason: 'Entered twice' });
    expect(c.fake.state.entries.get(e2.id)).toMatchObject({ tickets: 12, amountPaise: 300_000 });
    expect(await entryRow(c, e1.id)).toMatchObject({ syncState: 'synced', isVoided: true, deviceCreatedAt: e1.deviceCreatedAt });
    expect(await entryRow(c, e2.id)).toMatchObject({ syncState: 'synced', tickets: 12, amountPaise: 300_000 });
    expect(c.fake.state.pulls).toBe(1);
  });

  it('re_added_inactive_officer_merges_into_the_existing_row_and_keeps_duty', async () => {
    const c = await setup();
    const off = await c.officers.add('Rakesh Kumar');
    await c.db.kv.put({ key: DUTY_OFFICER_KEY, value: off.id });
    c.fake.state.officers.set(off.id, { id: off.id, name: 'Rakesh Kumar', isActive: true });
    await c.engine.runOnce(); // the original create goes through
    await c.db.officers.update(off.id, { isActive: false });
    const again = await c.officers.add('rakesh kumar');
    expect(again.id).toBe(off.id);
    expect(await pendingRows(c)).toHaveLength(1);

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'done', merged: 1 });
    const rows = await c.db.officers.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: off.id, isActive: true });
    expect(await kvValue(c, DUTY_OFFICER_KEY)).toBe(off.id);
    expect(await pendingRows(c)).toHaveLength(0);
  });

  it('merged bus remaps pending entries before they are sent (merged_bus_id_is_rewritten_in_buses_entries_and_outbox)', async () => {
    const c = await setup();
    c.fake.state.buses.set('srv-bus', { id: 'srv-bus', regNo: 'JH01AB1234', busType: 2, isActive: true });
    const off = await c.officers.add('Rakesh Kumar');
    const local = await c.buses.add('jh-01-ab-1234', BusType.Interstate);
    const e = await c.entries.create({ busId: local.id, officerId: off.id, tickets: 5, amountPaise: 150_000 });
    await c.db.kv.put({ key: DUTY_OFFICER_KEY, value: off.id });

    // The officer saves another entry on the local bus while the first push is in flight;
    // the second push is then answered 503, so its item stays in the outbox.
    let later: Entry | undefined;
    c.fake.state.onPush = async (n) => {
      if (n === 1) later = await c.entries.create({ busId: local.id, officerId: off.id, tickets: 1, amountPaise: 3_000 });
    };
    c.fake.state.pushFaults = [null, { status: 503, code: 'RETRY' }];

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'retry', errorCode: 'RETRY', pushed: 3, merged: 1, rejected: 0 });
    expect((await allBuses(c)).map((b) => [b.id, b.regKey])).toEqual([['srv-bus', 'JH01AB1234']]);
    expect(await entryRow(c, e.id)).toMatchObject({ busId: 'srv-bus', syncState: 'synced' });
    expect(await entryRow(c, later!.id)).toMatchObject({ busId: 'srv-bus', syncState: 'pending' });
    expect(await payloadsOf(c)).toEqual([expect.objectContaining({ op: 'create', id: later!.id, busId: 'srv-bus' })]);
    expect(c.fake.state.pushes[1]!.entries).toEqual([expect.objectContaining({ id: later!.id, busId: 'srv-bus' })]);
    expect(c.fake.state.pulls).toBe(0);
    expect(await kvValue(c, `idAlias:${local.id}`)).toBe('srv-bus');
  });

  it('DAY_LOCKED_rejection_marks_needsAdmin_drops_item_and_pull_restores_server_values', async () => {
    // 23:58 IST on 3 Dec
    const c = await setup('2026-12-03T18:28:00Z');
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.engine.runOnce();
    expect((await entryRow(c, e.id))?.syncState).toBe('synced');

    c.clock.advanceMs(60_000); // 23:59 IST: still the same day on the device
    await c.entries.update(e.id, { tickets: 40, amountPaise: 1_200_000 }, off.id);
    c.fake.state.businessDate = '2026-12-04'; // the push reaches the server after midnight
    c.fake.state.omitRejectedEntry = true; // only the pull can restore the values here

    const outcome = await c.engine.runOnce();

    expect(outcome).toEqual({ kind: 'done', pushed: 0, merged: 0, rejected: 1, pulled: 1 });
    expect(await pendingRows(c)).toEqual([]);
    expect(c.fake.state.entries.get(e.id)).toMatchObject({ tickets: 42, amountPaise: 1_260_000 });
    expect(await entryRow(c, e.id)).toMatchObject({ tickets: 42, amountPaise: 1_260_000, syncState: 'needsAdmin' });
  });

  it('a push that gets no answer in time is reported as TIMEOUT (a sleeping server), not NETWORK', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    msw.use(
      http.post(`${BASE}/api/sync/push`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const api = createApiClient(
      { getAccessToken: async () => 'access-1', getRefreshToken: async () => 'refresh-1', onTokens: async () => {}, onExpired: () => {} },
      { baseUrl: BASE, timeoutMs: 50 },
    );
    const engine = createSyncEngine({ db: c.db, api, deviceId: c.auth.deviceId, now: c.clock.now, isOnline: async () => true });

    const outcome = await engine.runOnce();

    expect(outcome).toEqual({ kind: 'retry', errorCode: 'TIMEOUT', pushed: 0, merged: 0, rejected: 0, pulled: 0 });
    const rows = await pendingRows(c);
    expect(rows).toHaveLength(3); // nothing lost
    expect(rows.every((r) => r.lastError === 'TIMEOUT')).toBe(true);
  });

  it('network_error_keeps_outbox_and_reports_retry', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    c.fake.state.pushFaults = ['network'];

    const outcome = await c.engine.runOnce();

    expect(outcome).toEqual({ kind: 'retry', errorCode: 'NETWORK', pushed: 0, merged: 0, rejected: 0, pulled: 0 });
    const rows = await pendingRows(c);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.attempts === 1 && r.lastError === 'NETWORK')).toBe(true);
    expect(c.fake.state.pulls).toBe(0);
  });

  it('retry after 503 resends the same opIds', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.entries.update(e.id, { tickets: 40 }, off.id);
    await c.entries.voidEntry(e.id, 'Entered twice', off.id);
    const before = await pendingRows(c);
    c.fake.state.pushFaults = [{ status: 503, code: 'RETRY' }];

    expect(await c.engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: 'RETRY', pushed: 0 });
    const kept = await pendingRows(c);
    expect(kept.map((r) => [r.id, r.seq, r.payloadJson])).toEqual(before.map((r) => [r.id, r.seq, r.payloadJson]));
    expect(kept.every((r) => r.attempts === 1 && r.lastError === 'RETRY')).toBe(true);

    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done', pushed: 5 });
    const [first, second] = c.fake.state.pushes;
    expect(second).toEqual(first);
    const opIdsOf = (p: typeof first) => p!.entries.map((x) => (x as { opId?: string }).opId).filter(Boolean);
    expect(opIdsOf(second)).toEqual(before.filter((r) => r.kind !== 'entryCreate' && r.kind !== 'bus' && r.kind !== 'officer').map((r) => r.id));
    expect(c.fake.state.appliedOps.size).toBe(2);
    expect(await entryRow(c, e.id)).toMatchObject({ syncState: 'synced', tickets: 40, isVoided: true });
  });

  it('response_lost_after_server_saved_then_resend_gives_duplicate_and_no_double_rows', async () => {
    const c = await setup();
    c.fake.state.buses.set('srv-bus', { id: 'srv-bus', regNo: 'JH01AB1234', busType: 2, isActive: true });
    const off = await c.officers.add('Rakesh Kumar');
    const local = await c.buses.add('JH01AB1234', BusType.Interstate);
    const e = await c.entries.create({ busId: local.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.entries.update(e.id, { tickets: 40 }, off.id);
    c.fake.state.pushFaults = ['lost'];

    const first = await c.engine.runOnce();
    expect(first).toMatchObject({ kind: 'retry', errorCode: 'NETWORK' });
    expect(await pendingRows(c)).toHaveLength(4); // the device never saw the answer
    expect(c.fake.state.entries.size).toBe(1); // but the server stored the push

    const second = await c.engine.runOnce();

    expect(second).toEqual({ kind: 'done', pushed: 4, merged: 1, rejected: 0, pulled: 1 });
    expect(c.fake.state.pushes[1]).toEqual(c.fake.state.pushes[0]); // same ids and opIds on resend
    expect(c.fake.state.entries.size).toBe(1);
    expect(c.fake.state.officers.size).toBe(1);
    expect(c.fake.state.buses.size).toBe(1);
    expect(c.fake.state.appliedOps.size).toBe(1);
    expect(c.fake.state.entries.get(e.id)).toMatchObject({ tickets: 40, busId: 'srv-bus' });
    expect(await pendingRows(c)).toEqual([]);
    expect(await entryRow(c, e.id)).toMatchObject({ syncState: 'synced', tickets: 40, busId: 'srv-bus' });
    expect((await allBuses(c)).map((b) => b.id)).toEqual(['srv-bus']);
  });

  it('two_triggers_at_once_run_a_single_sync', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });

    const [a, b] = await Promise.all([c.engine.runOnce(), c.engine.runOnce()]);

    expect(a).toBe(b);
    expect(c.fake.state.pushes).toHaveLength(1);
    expect(c.fake.state.pulls).toBe(1);

    await c.engine.runOnce(); // a later trigger runs again
    expect(c.fake.state.pulls).toBe(2);
  });

  it('a pull whose entries carry clockSuspect, serverReceivedAt and updatedAt is accepted', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    const outcome = await c.engine.runOnce();
    expect(outcome).toMatchObject({ kind: 'done', pulled: 1 });
    expect((await c.entries.get(e.id))?.syncState).toBe('synced');
  });

  it('pull does not overwrite an entry with a pending outbox item (pull_keeps_unsynced_local_entries_visible)', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.engine.runOnce();

    // While the pull is on the wire, the officer edits e and saves a new entry.
    let fresh: Entry | undefined;
    c.fake.state.onPull = async () => {
      await c.entries.update(e.id, { tickets: 99 }, off.id);
      fresh = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 7, amountPaise: 21_000 });
    };

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'done', pushed: 0, pulled: 1 });
    expect(c.fake.state.pushes).toHaveLength(1); // nothing to push before the pull
    expect(await entryRow(c, e.id)).toMatchObject({ tickets: 99, syncState: 'pending' });
    expect(await entryRow(c, fresh!.id)).toMatchObject({ tickets: 7, syncState: 'pending' });
    expect((await c.entries.getDay(TODAY)).entries.map((x) => x.id).sort()).toEqual([e.id, fresh!.id].sort());
    expect(await pendingRows(c)).toHaveLength(2);
  });

  it('outbox_is_sent_in_chunks_of_200_in_order', { timeout: 30_000 }, async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    for (let i = 0; i < 300; i++) await c.entries.create({ busId: bus.id, officerId: off.id, tickets: i, amountPaise: i * 100 });
    const busB = await c.buses.add('BR06C7781', BusType.Intrastate);
    for (let i = 0; i < 147; i++) await c.entries.create({ busId: busB.id, officerId: off.id, tickets: i, amountPaise: 1 });
    const rows = await pendingRows(c);
    expect(rows).toHaveLength(450);

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'done', pushed: 450, rejected: 0 });
    const pushes = c.fake.state.pushes;
    expect(pushes.map((p) => p.officers.length + p.buses.length + p.entries.length)).toEqual([200, 200, 50]);
    pushes.forEach((p, k) => {
      const chunk = rows.slice(k * 200, k * 200 + 200);
      const ofKind = (kinds: string[]) =>
        chunk.filter((r) => kinds.includes(r.kind)).map((r) => (JSON.parse(r.payloadJson) as { id: string }).id);
      expect(p.officers.map((o) => (o as { id: string }).id)).toEqual(ofKind(['officer']));
      expect(p.buses.map((o) => (o as { id: string }).id)).toEqual(ofKind(['bus']));
      expect(p.entries.map((o) => (o as { id: string }).id)).toEqual(ofKind(['entryCreate', 'entryUpdate', 'entryVoid']));
    });
    expect(pushes[1]!.buses).toEqual([expect.objectContaining({ id: busB.id })]);
    expect(await pendingRows(c)).toEqual([]);
    expect(c.fake.state.entries.size).toBe(447);
    expect(await c.db.entries.where('syncState').equals('synced').count()).toBe(447);
  });

  it('expired_session_stops_sync_and_keeps_outbox', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    c.fake.state.token = 'someone-else';
    let requests = 0;
    const count = () => {
      requests++;
    };
    msw.events.on('request:start', count);
    let refreshes = 0;
    msw.use(
      http.post(`${BASE}/api/auth/refresh`, () => {
        refreshes++;
        return HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });
      }),
    );

    const outcome = await c.engine.runOnce();

    expect(outcome).toEqual({ kind: 'stopped', errorCode: 'EXPIRED', pushed: 0, merged: 0, rejected: 0, pulled: 0 });
    expect(refreshes).toBe(1);
    expect(useSessionStore.getState().state).toBe('expired');
    expect(await pendingRows(c)).toHaveLength(3);
    expect(c.fake.state.pulls).toBe(0);

    // Once expired, later runs do not touch the network at all.
    const again = await c.engine.runOnce();
    expect(again).toMatchObject({ kind: 'stopped', errorCode: 'EXPIRED' });
    expect(requests).toBe(2); // the first run's push and refresh only
    msw.events.removeListener('request:start', count);
  });

  it('a 401 after a successful refresh ends the session so the app goes to sign-in', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    c.fake.state.token = 'nobody-has-this'; // the server refuses every access token, even a fresh one
    let refreshes = 0;
    msw.use(
      http.post(`${BASE}/api/auth/refresh`, () => {
        refreshes++;
        return HttpResponse.json({ accessToken: 'access-2', refreshToken: 'refresh-2', role: 'Officer', expiresAt: '2026-12-03T10:30:00Z' });
      }),
    );

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'stopped', errorCode: 'EXPIRED' });
    expect(refreshes).toBe(1);
    expect(useSessionStore.getState().state).toBe('expired');
    expect(await kvValue(c, REFRESH_TOKEN_KEY)).toBeUndefined();
    expect(await kvValue(c, ROLE_KEY)).toBeUndefined();
    expect(await pendingRows(c)).toHaveLength(3); // local data kept
  });

  it('does not sync when signed out', async () => {
    const c = await setup();
    await basics(c);
    useSessionStore.setState({ state: 'signedOut' });
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'stopped', errorCode: 'SIGNED_OUT' });
    expect(c.fake.state.pushes).toHaveLength(0);
  });

  it('admin session never pushes', async () => {
    const c = await setup();
    await basics(c);
    let requests = 0;
    const count = () => {
      requests++;
    };
    msw.events.on('request:start', count);
    useSessionStore.setState({ state: 'admin' });

    expect(await c.engine.runOnce()).toEqual({
      kind: 'blocked',
      errorCode: 'FORBIDDEN',
      pushed: 0,
      merged: 0,
      rejected: 0,
      pulled: 0,
    });
    expect(requests).toBe(0);
    expect(c.fake.state.pushes).toHaveLength(0);
    expect(await pendingRows(c)).toHaveLength(2);
    msw.events.removeListener('request:start', count);
  });

  it('takes the session from an injected function (service worker), not the store', async () => {
    const c = await setup();
    await basics(c);
    useSessionStore.setState({ state: 'signedOut' });
    let session: 'officer' | 'admin' = 'admin';
    const engine = createSyncEngine({
      db: c.db,
      api: c.auth.api,
      deviceId: c.auth.deviceId,
      isOnline: async () => true,
      sessionState: () => session,
    });
    expect(await engine.runOnce()).toMatchObject({ kind: 'blocked', errorCode: 'FORBIDDEN' });
    session = 'officer';
    expect(await engine.runOnce()).toMatchObject({ kind: 'done', pushed: 2 });
  });

  it('a_400_keeps_the_outbox_and_blocks', async () => {
    const c = await setup();
    await basics(c);
    c.fake.state.pushFaults = [{ status: 400, code: 'VALIDATION' }];

    const outcome = await c.engine.runOnce();

    expect(outcome).toMatchObject({ kind: 'blocked', errorCode: 'VALIDATION', pushed: 0 });
    expect((await pendingRows(c)).map((r) => [r.attempts, r.lastError])).toEqual([
      [1, 'VALIDATION'],
      [1, 'VALIDATION'],
    ]);
    expect(c.fake.state.pulls).toBe(0);
  });

  it('a_403_blocks_with_FORBIDDEN', async () => {
    const c = await setup();
    await basics(c);
    c.fake.state.pushFaults = [{ status: 403, code: 'FORBIDDEN' }];
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'blocked', errorCode: 'FORBIDDEN' });
    expect(await pendingRows(c)).toHaveLength(2);
  });

  it.each([
    [429, 'RATE_LIMITED'],
    [503, 'RETRY'],
    [500, 'INTERNAL'],
  ])('a %i keeps the outbox and asks for a retry', async (status, code) => {
    const c = await setup();
    await basics(c);
    c.fake.state.pushFaults = [{ status, code }];
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: code, pushed: 0 });
    expect(await pendingRows(c)).toHaveLength(2);
  });

  it('results_that_do_not_match_the_items_change_nothing', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    c.fake.state.pushFaults = [
      { results: [{ id: off.id, status: 'accepted' }] }, // one result for two items
      { results: [{ id: bus.id, status: 'accepted' }, { id: off.id, status: 'accepted' }] }, // wrong order
      { results: [{ id: off.id, status: 'accepted' }, { id: bus.id, status: 'stored' }] }, // unknown status
      { results: 'nope' },
    ];
    for (let i = 0; i < 4; i++) {
      expect(await c.engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: 'BAD_RESPONSE' });
      expect(await pendingRows(c)).toHaveLength(2);
    }
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done', pushed: 2 });
  });

  it('offline_skips_the_run_without_a_request', async () => {
    const c = await setup();
    await basics(c);
    const engine = createSyncEngine({ db: c.db, api: c.auth.api, deviceId: c.auth.deviceId }); // navigator.onLine decides
    let online = false;
    setOnLine(() => online);

    expect(await engine.runOnce()).toEqual({ kind: 'offline', pushed: 0, merged: 0, rejected: 0, pulled: 0 });
    expect(c.fake.state.pushes).toHaveLength(0);
    expect(await pendingRows(c)).toHaveLength(2);

    online = true;
    expect(await engine.runOnce()).toMatchObject({ kind: 'done', pushed: 2 });
  });

  it('an empty outbox pulls without pushing', async () => {
    const c = await setup();
    expect(await c.engine.runOnce()).toEqual({ kind: 'done', pushed: 0, merged: 0, rejected: 0, pulled: 0 });
    expect(c.fake.state.pushes).toHaveLength(0);
    expect(c.fake.state.pulls).toBe(1);
  });

  it('a failed pull after a good push is retried and the push is kept', async () => {
    const c = await setup();
    await basics(c);
    c.fake.state.pullFaults = [{ status: 503, code: 'INTERNAL' }];
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: 'INTERNAL', pushed: 2 });
    expect(await pendingRows(c)).toEqual([]);
  });

  it('a pull with money that is not an integer is retried and changes nothing', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.engine.runOnce();
    c.fake.state.entries.get(e.id)!.amountPaise = 12_600.5;

    expect(await c.engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: 'BAD_RESPONSE' });
    expect(await entryRow(c, e.id)).toMatchObject({ amountPaise: 1_260_000, syncState: 'synced' });
  });

  it('a rejected result whose entry carries bad money is retried and changes nothing', async () => {
    const c = await setup('2026-12-03T18:28:00Z');
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.engine.runOnce();
    await c.entries.update(e.id, { tickets: 40 }, off.id);
    c.fake.state.businessDate = '2026-12-04';
    (c.fake.state.entries.get(e.id) as unknown as { tickets: unknown }).tickets = '42';

    expect(await c.engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: 'BAD_RESPONSE', rejected: 0 });
    expect(await pendingRows(c)).toHaveLength(1);
    expect(await entryRow(c, e.id)).toMatchObject({ tickets: 40, syncState: 'pending' });
  });

  it('a pull that is not JSON is retried', async () => {
    const c = await setup();
    msw.use(http.get(`${BASE}/api/sync/pull`, () => new HttpResponse('<html/>', { status: 200 })));
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: 'BAD_RESPONSE' });
  });

  it('clock offset recorded from pull serverTime', async () => {
    const c = await setup();
    // The server is 10 minutes ahead of the device's clock (NOW).
    c.fake.state.serverTime = () => '2026-12-03T04:40:00+00:00';
    await c.engine.runOnce();
    expect(await kvValue(c, SERVER_CLOCK_OFFSET_KEY)).toBe('600000');
  });

  it('a run while another holder has the sync lock sends nothing and asks for a retry', async () => {
    const c = await setup();
    await basics(c);
    const locks = fakeLockManager();
    restores.push(setNavigatorLocks(locks));
    locks.held.add('busstand-sync'); // another tab, or the service worker

    expect(await c.engine.runOnce()).toEqual({ kind: 'retry', errorCode: 'BUSY', pushed: 0, merged: 0, rejected: 0, pulled: 0 });
    expect(c.fake.state.pushes).toHaveLength(0);
    expect(c.fake.state.pulls).toBe(0);
    expect((await pendingRows(c)).every((r) => r.attempts === 0)).toBe(true);

    locks.held.delete('busstand-sync');
    expect(await c.engine.runOnce()).toMatchObject({ kind: 'done', pushed: 2 });
  });

  it('a local database failure ends the run as a retry and releases the lock', async () => {
    const c = await setup();
    await basics(c);
    const locks = fakeLockManager();
    restores.push(setNavigatorLocks(locks));
    const engine = createSyncEngine({
      db: c.db,
      api: c.auth.api,
      deviceId: () => Promise.reject(new Error('disk full')),
      isOnline: async () => true,
    });
    expect(await engine.runOnce()).toMatchObject({ kind: 'retry', errorCode: 'LOCAL' });
    expect(locks.held.size).toBe(0);
    expect(await pendingRows(c)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------

describe('buildPushRequest', () => {
  it('splits items into the three lists, keeping outbox order inside each', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    const off2 = await c.officers.add('Sita Devi');
    const bus2 = await c.buses.add('BR06C7781', BusType.Intrastate);
    await c.entries.voidEntry(e.id, 'oops', off2.id);
    const rows = await pendingRows(c);

    const { body, order } = buildPushRequest(rows, 'dev-1');

    expect(body.deviceId).toBe('dev-1');
    expect(body.officers.map((o) => (o as { id: string }).id)).toEqual([off.id, off2.id]);
    expect(body.buses.map((o) => (o as { id: string }).id)).toEqual([bus.id, bus2.id]);
    expect(body.entries.map((o) => (o as { op: string }).op)).toEqual(['create', 'void']);
    expect(body.entries[1]).toEqual(JSON.parse(rows[5]!.payloadJson));
    expect(order.map((r) => r.kind)).toEqual(['officer', 'officer', 'bus', 'bus', 'entryCreate', 'entryVoid']);
  });
});

describe('applyPushResults', () => {
  const ok = (id: string) => ({ id, status: 'accepted' as const });

  it('canonicalId_on_duplicate_remaps_rows_entries_pending_outbox_and_duty_officer', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
    await c.entries.voidEntry(e.id, 'oops', off.id);
    await c.db.kv.put({ key: DUTY_OFFICER_KEY, value: off.id });
    // The canonical bus is already on the device (under its renamed registration), and deactivated.
    await c.db.buses.add({
      id: 'C-bus',
      regNo: 'JH01AB9999',
      regKey: 'JH01AB9999',
      busType: 2,
      isActive: false,
      createdAt: 'x',
      updatedAt: 'x',
    });
    const [offRow, busRow] = await pendingRows(c);

    const counts = await applyPushResults(c.db, [offRow!, busRow!], [
      { id: off.id, status: 'duplicate', canonicalId: 'C-off' },
      { id: bus.id, status: 'merged', canonicalId: 'C-bus' },
    ]);

    expect(counts).toEqual({ pushed: 2, merged: 2, rejected: 0 });
    expect((await allBuses(c)).map((b) => [b.id, b.isActive])).toEqual([['C-bus', true]]);
    expect((await c.db.officers.toArray()).map((o) => [o.id, o.name])).toEqual([['C-off', 'Rakesh Kumar']]);
    expect(await entryRow(c, e.id)).toMatchObject({ busId: 'C-bus', officerId: 'C-off', syncState: 'pending' });
    expect(await payloadsOf(c)).toEqual([
      expect.objectContaining({ op: 'create', busId: 'C-bus', officerId: 'C-off' }),
      expect.objectContaining({ op: 'void', officerId: 'C-off' }),
    ]);
    expect(await kvValue(c, DUTY_OFFICER_KEY)).toBe('C-off');
    expect(await kvValue(c, `idAlias:${bus.id}`)).toBe('C-bus');
    expect(await kvValue(c, `idAlias:${off.id}`)).toBe('C-off');
  });

  it('rejected_with_entry_overwrites_the_local_copy_and_keeps_needsAdmin', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.entries.update(e.id, { tickets: 40 }, off.id);
    const rows = await pendingRows(c);
    const server: ServerEntry = {
      id: e.id,
      busId: 'srv-bus',
      officerId: 'srv-off',
      regNoSnapshot: 'JH01AB1234',
      busTypeSnapshot: 2,
      officerNameSnapshot: 'Rakesh Kumar',
      tickets: 41,
      amountPaise: 1_230_000,
      businessDate: '2026-12-02',
      deviceCreatedAt: '2026-12-02T09:13:00+00:00',
      isVoided: true,
      voidReason: 'admin fixed it',
    };

    const counts = await applyPushResults(c.db, rows, [
      ok(off.id),
      ok(bus.id),
      ok(e.id),
      { id: e.id, status: 'rejected', code: 'DAY_LOCKED', entry: server },
    ]);

    expect(counts).toEqual({ pushed: 3, merged: 0, rejected: 1 });
    expect(await pendingRows(c)).toEqual([]);
    expect(await entryRow(c, e.id)).toMatchObject({
      ...server,
      deviceCreatedAt: '2026-12-02T09:13:00.000Z',
      syncState: 'needsAdmin',
    });
  });

  it('a rejected entry copy does not overwrite a newer local change still in the outbox', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1_260_000 });
    await c.entries.update(e.id, { tickets: 40 }, off.id);
    await c.entries.update(e.id, { tickets: 39, amountPaise: 1_170_000 }, off.id);
    const [o, b, create, u1] = await pendingRows(c);
    const server = { ...(await entryRow(c, e.id))!, tickets: 42, amountPaise: 1_260_000 } as unknown as ServerEntry;

    await applyPushResults(c.db, [o!, b!, create!, u1!], [
      ok(off.id),
      ok(bus.id),
      ok(e.id),
      { id: e.id, status: 'rejected', code: 'DAY_LOCKED', entry: server },
    ]);

    expect(await entryRow(c, e.id)).toMatchObject({ tickets: 39, amountPaise: 1_170_000, syncState: 'needsAdmin' });
    expect(await payloadsOf(c)).toEqual([expect.objectContaining({ op: 'update', tickets: 39 })]);
  });

  it('a rejected entry copy for another id is ignored', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1 });
    const rows = await pendingRows(c);
    const other = { ...(await entryRow(c, e.id))!, id: 'someone-else', tickets: 1 } as unknown as ServerEntry;
    await applyPushResults(c.db, rows, [ok(off.id), ok(bus.id), { id: e.id, status: 'rejected', code: 'VALIDATION', entry: other }]);
    expect(await entryRow(c, e.id)).toMatchObject({ tickets: 42, syncState: 'needsAdmin' });
    expect(await entryRow(c, 'someone-else')).toBeUndefined();
  });

  it('a rejection without entry marks needsAdmin and keeps local values', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1 });
    const rows = await pendingRows(c);
    await applyPushResults(c.db, rows, [ok(off.id), ok(bus.id), { id: e.id, status: 'rejected', code: 'VALIDATION' }]);
    expect(await entryRow(c, e.id)).toMatchObject({ tickets: 42, syncState: 'needsAdmin' });
    expect(await pendingRows(c)).toEqual([]);
  });

  it('an entry stays pending while later outbox items for it remain', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1 });
    await c.entries.update(e.id, { tickets: 40 }, off.id);
    const [o, b, create, update] = await pendingRows(c);

    await applyPushResults(c.db, [o!, b!, create!], [ok(off.id), ok(bus.id), ok(e.id)]);
    expect((await entryRow(c, e.id))?.syncState).toBe('pending');

    await applyPushResults(c.db, [update!], [{ id: e.id, status: 'duplicate' }]);
    expect((await entryRow(c, e.id))?.syncState).toBe('synced');
  });

  it('needsAdmin is not cleared by a later accepted item', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const e = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 42, amountPaise: 1 });
    await c.entries.update(e.id, { tickets: 40 }, off.id);
    await c.entries.update(e.id, { tickets: 41 }, off.id);
    const [o, b, create, u1, u2] = await pendingRows(c);
    await applyPushResults(c.db, [o!, b!, create!, u1!, u2!], [
      ok(off.id),
      ok(bus.id),
      ok(e.id),
      { id: e.id, status: 'rejected', code: 'VALIDATION' },
      ok(e.id),
    ]);
    expect((await entryRow(c, e.id))?.syncState).toBe('needsAdmin');
  });

  it('a rejected bus or officer create drops the item and deactivates the local row', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const [o, b] = await pendingRows(c);
    expect(await applyPushResults(c.db, [o!, b!], [ok(off.id), { id: bus.id, status: 'rejected', code: 'VALIDATION' }])).toEqual({
      pushed: 1,
      merged: 0,
      rejected: 1,
    });
    expect(await pendingRows(c)).toEqual([]);
    expect((await allBuses(c)).map((x) => [x.id, x.isActive])).toEqual([[bus.id, false]]);
    expect(await c.buses.search('JH01')).toEqual([]);

    const off2 = await c.officers.add('Sita Devi');
    const [o2] = await pendingRows(c);
    await applyPushResults(c.db, [o2!], [{ id: off2.id, status: 'rejected', code: 'VALIDATION' }]);
    expect((await c.officers.listActive()).map((x) => x.id)).toEqual([off.id]);
  });

  it('results that do not match the items throw BAD_RESPONSE and change nothing', async () => {
    const c = await setup();
    const { off } = await basics(c);
    const rows = await pendingRows(c);
    await expect(applyPushResults(c.db, rows, [ok(off.id)])).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    expect(await pendingRows(c)).toHaveLength(2);
  });
});

describe('ingestPull', () => {
  const sEntry = (over: Partial<ServerEntry> & { id: string }): ServerEntry => ({
    busId: 'b1',
    officerId: 'o1',
    regNoSnapshot: 'JH01AB1234',
    busTypeSnapshot: 2,
    officerNameSnapshot: 'Rakesh Kumar',
    tickets: 1,
    amountPaise: 100,
    businessDate: TODAY,
    deviceCreatedAt: '2026-12-03T04:00:00+00:00',
    isVoided: false,
    voidReason: null,
    ...over,
  });
  const pull = (over: Partial<PullResponse>): PullResponse => ({
    serverTime: '2026-12-03T04:30:00+00:00',
    businessDate: TODAY,
    buses: [],
    officers: [],
    entries: [],
    ...over,
  });

  it('remembers how far the server clock is from the device clock at receipt', async () => {
    const c = await setup();
    const at = (iso: string) => () => new Date(iso);
    await ingestPull(c.db, pull({ serverTime: '2026-12-03T04:40:00+00:00' }), at('2026-12-03T04:30:00Z'));
    expect(await kvValue(c, SERVER_CLOCK_OFFSET_KEY)).toBe('600000');
    await ingestPull(c.db, pull({ serverTime: '2026-12-03T10:00:00.1234567+05:30' }), at('2026-12-03T04:30:01.123Z'));
    expect(await kvValue(c, SERVER_CLOCK_OFFSET_KEY)).toBe('-1000');
  });

  it('keeps the last offset when the server time cannot be read', async () => {
    const c = await setup();
    await ingestPull(c.db, pull({ serverTime: '2026-12-03T04:40:00Z' }), () => new Date('2026-12-03T04:30:00Z'));
    await ingestPull(c.db, pull({ serverTime: 'not a time' }), () => new Date('2026-12-03T04:30:00Z'));
    expect(await kvValue(c, SERVER_CLOCK_OFFSET_KEY)).toBe('600000');
  });

  it.each([
    ['a float amount', { entries: [sEntry({ id: 'x', amountPaise: 1.5 })] }],
    ['a string amount', { entries: [sEntry({ id: 'x', amountPaise: '100' as unknown as number })] }],
    ['an unsafe integer', { entries: [sEntry({ id: 'x', tickets: 2 ** 53 })] }],
    ['a bad snapshot bus type', { entries: [sEntry({ id: 'x', busTypeSnapshot: 3 })] }],
    ['a bad bus type', { buses: [{ id: 'b', regNo: 'JH01', busType: 0, isActive: true }] }],
  ])('rejects a snapshot with %s and applies nothing', async (_label, over) => {
    const c = await setup();
    await expect(ingestPull(c.db, pull(over as Partial<PullResponse>))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    expect(await c.db.entries.toArray()).toEqual([]);
    expect(await allBuses(c)).toEqual([]);
    expect(await c.db.kv.get(SERVER_CLOCK_OFFSET_KEY)).toBeUndefined();
  });

  it('upserts buses, including two that swapped registrations', async () => {
    const c = await setup();
    const a = await c.buses.add('JH01AB1111', BusType.Interstate);
    const b = await c.buses.add('JH01AB2222', BusType.Interstate);
    await c.outbox.remove((await pendingRows(c)).map((r) => r.id));

    await ingestPull(
      c.db,
      pull({
        buses: [
          { id: a.id, regNo: 'JH01AB2222', busType: 1, isActive: true },
          { id: b.id, regNo: 'JH 01 AB 1111', busType: 2, isActive: false },
          { id: 'new', regNo: 'BR06C7781', busType: 1, isActive: true },
        ],
      }),
    );

    const rows = Object.fromEntries((await allBuses(c)).map((x) => [x.id, x]));
    expect(rows[a.id]).toMatchObject({ regNo: 'JH01AB2222', regKey: 'JH01AB2222', busType: 1, isActive: true, createdAt: a.createdAt });
    expect(rows[b.id]).toMatchObject({ regNo: 'JH 01 AB 1111', regKey: 'JH01AB1111', isActive: false });
    expect(rows.new).toMatchObject({ regKey: 'BR06C7781', isActive: true });
  });

  it('a server bus whose key a not-yet-pushed local bus holds waits for the merge', async () => {
    const c = await setup();
    const local = await c.buses.add('JH01AB1234', BusType.Interstate); // pending in the outbox

    await ingestPull(c.db, pull({ buses: [{ id: 'srv', regNo: 'JH01AB1234', busType: 2, isActive: true }] }));

    expect((await allBuses(c)).map((x) => [x.id, x.regKey])).toEqual([[local.id, 'JH01AB1234']]);
    expect(await pendingRows(c)).toHaveLength(1);
  });

  it('marks officers missing from the list inactive unless a pending item uses them', async () => {
    const c = await setup();
    const kept = await c.officers.add('Kept Active');
    const gone = await c.officers.add('Deactivated');
    const pendingCreate = await c.officers.add('Not Pushed Yet');
    const usedByEntry = await c.officers.add('On An Entry');
    const bus = await c.buses.add('JH01AB1234', BusType.Interstate);
    await c.outbox.remove(
      (await pendingRows(c)).filter((r) => (JSON.parse(r.payloadJson) as { id: string }).id !== pendingCreate.id).map((r) => r.id),
    );
    await c.entries.create({ busId: bus.id, officerId: usedByEntry.id, tickets: 1, amountPaise: 1 });

    await ingestPull(c.db, pull({ officers: [{ id: kept.id, name: 'Kept  Active' }, { id: 'srv-off', name: 'Sita Devi' }] }));

    const active = Object.fromEntries((await c.db.officers.toArray()).map((o) => [o.id, o.isActive]));
    expect(active).toEqual({
      [kept.id]: true,
      [gone.id]: false,
      [pendingCreate.id]: true,
      [usedByEntry.id]: true,
      'srv-off': true,
    });
    expect(await c.db.officers.get(kept.id)).toMatchObject({ name: 'Kept  Active', nameKey: 'kept active' });
    // returned officers are active again
    await c.db.officers.update(kept.id, { isActive: false });
    await ingestPull(c.db, pull({ officers: [{ id: kept.id, name: 'Kept Active' }] }));
    expect((await c.db.officers.get(kept.id))?.isActive).toBe(true);
  });

  it('replaces entries of today and yesterday, keeping local ones still in the outbox', async () => {
    const c = await setup();
    const { off, bus } = await basics(c);
    const pendingEdit = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 5, amountPaise: 500 });
    const synced = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 6, amountPaise: 600 });
    const flagged = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 7, amountPaise: 700 });
    const vanished = await c.entries.create({ busId: bus.id, officerId: off.id, tickets: 8, amountPaise: 800 });
    await c.outbox.remove((await pendingRows(c)).map((r) => r.id));
    await c.db.entries.toCollection().modify({ syncState: 'synced' });
    await c.db.entries.update(flagged.id, { syncState: 'needsAdmin' });
    await c.entries.update(pendingEdit.id, { tickets: 50 }, off.id); // back in the outbox
    // an old synced entry outside the window stays as it is
    await c.db.entries.add({
      id: 'old',
      busId: 'b',
      officerId: 'o',
      regNoSnapshot: 'R',
      busTypeSnapshot: 1,
      officerNameSnapshot: 'N',
      tickets: 1,
      amountPaise: 1,
      businessDate: '2026-11-30',
      shift: 'morning',
      deviceCreatedAt: '2026-11-30T04:00:00.000Z',
      isVoided: false,
      voidReason: null,
      syncState: 'synced',
      updatedAt: 'x',
    });

    const pulled = await ingestPull(
      c.db,
      pull({
        entries: [
          sEntry({ id: pendingEdit.id, tickets: 5 }),
          sEntry({ id: synced.id, tickets: 60, isVoided: true, voidReason: 'admin' }),
          sEntry({ id: flagged.id, tickets: 70 }),
          sEntry({ id: 'from-server', businessDate: '2026-12-02', deviceCreatedAt: '2026-12-02T15:00:00.1234567+05:30' }),
        ],
      }),
    );

    expect(pulled).toBe(4);
    expect(await entryRow(c, pendingEdit.id)).toMatchObject({ tickets: 50, syncState: 'pending' });
    expect(await entryRow(c, synced.id)).toMatchObject({ tickets: 60, isVoided: true, voidReason: 'admin', syncState: 'synced' });
    expect(await entryRow(c, flagged.id)).toMatchObject({ tickets: 70, syncState: 'needsAdmin' });
    expect(await entryRow(c, 'from-server')).toMatchObject({
      businessDate: '2026-12-02',
      deviceCreatedAt: '2026-12-02T09:30:00.123Z',
      syncState: 'synced',
    });
    expect(await entryRow(c, vanished.id)).toBeUndefined();
    expect(await entryRow(c, 'old')).toMatchObject({ syncState: 'synced' });
  });
});

describe('normaliseInstant', () => {
  it.each([
    ['2026-12-02T09:13:00+00:00', '2026-12-02T09:13:00.000Z'],
    ['2026-12-02T09:13:00Z', '2026-12-02T09:13:00.000Z'],
    ['2026-12-02T09:13:00.5Z', '2026-12-02T09:13:00.500Z'],
    ['2026-12-02T14:43:00.1234567+05:30', '2026-12-02T09:13:00.123Z'],
    ['2026-12-03T01:00:00-02:00', '2026-12-03T03:00:00.000Z'],
    ['2026-12-02T09:13:00.123Z', '2026-12-02T09:13:00.123Z'],
  ])('%s -> %s', (input, expected) => {
    expect(normaliseInstant(input)).toBe(expected);
  });

  it('leaves text it cannot read unchanged', () => {
    expect(normaliseInstant('yesterday')).toBe('yesterday');
  });
});
