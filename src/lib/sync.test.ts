// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SessionRow } from '../storage/db';

/**
 * The engine's contract, with the server faked: the sync should do nothing when
 * signed out, adopt rows it has never seen, and — the point of the diff — never
 * rewrite a row that already matches, or every sync would archive every row.
 */
const fake = vi.hoisted(() => ({
  client: null as unknown,
  session: { user: { id: 'u1' } } as unknown,
  remote: { programs: [] as unknown[], sessions: [] as unknown[] } as Record<string, unknown[]>,
  upserts: [] as Array<{ table: string; rows: Array<Record<string, unknown>> }>,
  selects: 0,
}));

vi.mock('../lib/supabase', () => ({
  get supabase() {
    return fake.client;
  },
}));

import { db } from '../storage/db';
import type { Program } from '../engine/types';
import { sync, getLastSync } from './sync';

function buildClient() {
  return {
    auth: { getSession: async () => ({ data: { session: fake.session }, error: null }) },
    from(table: string) {
      return {
        select: async () => {
          fake.selects += 1;
          return { data: fake.remote[table] ?? [], error: null };
        },
        upsert: async (rows: Array<Record<string, unknown>>) => {
          fake.upserts.push({ table, rows });
          return { error: null };
        },
      };
    },
  } as unknown as SupabaseClient;
}

function sessionRow(id: string, over: Partial<SessionRow> = {}): SessionRow {
  return {
    id,
    stateVersion: 1,
    programId: 'p1',
    programName: 'Push',
    status: 'completed',
    startedAt: 1_000,
    finishedAt: 2_000,
    state: { sessionId: id, status: 'completed', exerciseRecords: [] },
    ...over,
  } as SessionRow;
}

/** Same data, keys in another order — jsonb does not keep the order the client sent. */
function reorder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reorder);
  if (value !== null && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(row).reverse().map((key) => [key, reorder(row[key])]));
  }
  return value;
}

function program(name: string): Program {
  return {
    id: 'p1',
    name,
    description: null,
    scheduleDays: [],
    estimatedDurationMinutes: null,
    exercises: [],
    raw: '{}',
  };
}

/** Both sides hold `name`; the pass that follows establishes the base map. */
async function givenBothSidesHave(name: string): Promise<void> {
  await db.programs.put(program(name));
  fake.remote.programs = [{ id: 'p1', name, data: reorder(program(name)) }];
  await sync();
  expect(fake.upserts).toHaveLength(0);
}

beforeEach(async () => {
  fake.client = buildClient();
  fake.session = { user: { id: 'u1' } };
  fake.remote = { programs: [], sessions: [] };
  fake.upserts = [];
  fake.selects = 0;
  await db.transaction('rw', db.programs, db.sessions, async () => {
    await db.programs.clear();
    await db.sessions.clear();
  });
  // The base map is what decides "changed", so no test starts holding another's.
  localStorage.removeItem('wc-sync-base');
});

describe('sync', () => {
  it('calls nothing at all when signed out or with no client (C8)', async () => {
    fake.session = null;
    expect(await sync()).toEqual({ status: 'signed-out' });
    expect(fake.selects).toBe(0);
    expect(fake.upserts).toHaveLength(0);

    fake.client = null;
    expect(await sync()).toEqual({ status: 'signed-out' });
    expect(fake.selects).toBe(0);
    expect(fake.upserts).toHaveLength(0);
  });

  it('short-circuits when offline, before any request', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await sync()).toEqual({ status: 'offline' });
    expect(fake.selects).toBe(0);
    expect(fake.upserts).toHaveLength(0);
    vi.restoreAllMocks();
  });

  it('adopts a session that only exists on the server (C3)', async () => {
    const row = sessionRow('remote-1', { programName: 'Pull' });
    fake.remote.sessions = [{ id: row.id, started_at: row.startedAt, data: reorder(row) }];

    expect(await sync()).toEqual({ status: 'ok', pushed: 0, pulled: 1 });

    const stored = await db.sessions.get('remote-1');
    expect(stored?.programName).toBe('Pull');
    // Nothing to send back: the row came from the server in the first place.
    expect(fake.upserts).toHaveLength(0);
    expect(getLastSync().lastSyncedAt).not.toBeNull();
  });

  it('does not upsert a row that already matches the server, key order included', async () => {
    const row = sessionRow('same-1');
    await db.sessions.put(row);
    fake.remote.sessions = [{ id: row.id, started_at: row.startedAt, data: reorder(row) }];

    expect(await sync()).toEqual({ status: 'ok', pushed: 0, pulled: 0 });
    expect(fake.upserts).toHaveLength(0);
  });

  it('upserts the row that differs, without sending a timestamp (C4)', async () => {
    await db.sessions.put(sessionRow('diff-1', { programName: 'Local wins' }));
    fake.remote.sessions = [{ id: 'diff-1', started_at: 1_000, data: sessionRow('diff-1') }];

    const result = await sync();
    expect(result).toEqual({ status: 'ok', pushed: 1, pulled: 0 });

    expect(fake.upserts).toHaveLength(1);
    const [upsert] = fake.upserts;
    expect(upsert.table).toBe('sessions');
    expect(Object.keys(upsert.rows[0]).sort()).toEqual(['data', 'id', 'started_at']);
    expect((upsert.rows[0].data as SessionRow).programName).toBe('Local wins');
    // The server's copy is untouched locally: local wins on push, the archive keeps it.
    expect((await db.sessions.get('diff-1'))?.programName).toBe('Local wins');
  });

  it('reports a failed pass as a one-line message instead of throwing', async () => {
    fake.client = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null }) },
      from: () => ({
        select: async () => ({ data: null, error: { message: 'JWT expired' } }),
        upsert: async () => ({ error: null }),
      }),
    } as unknown as SupabaseClient;

    const result = await sync();
    expect(result.status).toBe('failed');
    expect(result).toEqual({ status: 'failed', error: 'programs: JWT expired' });
  });

  it('applies a program edited only on the server, and pushes nothing back', async () => {
    await givenBothSidesHave('Old');

    // The phone renamed the program; this device still holds what the base recorded.
    fake.remote.programs = [{ id: 'p1', name: 'Renamed', data: reorder(program('Renamed')) }];
    expect(await sync()).toEqual({ status: 'ok', pushed: 0, pulled: 1 });

    expect((await db.programs.get('p1'))?.name).toBe('Renamed');
    expect(fake.upserts).toHaveLength(0);
  });

  it('pushes an edit this device made and never reverts it', async () => {
    await givenBothSidesHave('Old');

    await db.programs.put(program('Mine'));
    expect(await sync()).toEqual({ status: 'ok', pushed: 1, pulled: 0 });

    expect(fake.upserts).toHaveLength(1);
    expect(fake.upserts[0].rows[0].name).toBe('Mine');
    expect((await db.programs.get('p1'))?.name).toBe('Mine');

    // Second pass: the base now matches, so the row is not rewritten again.
    fake.remote.programs = [{ id: 'p1', name: 'Mine', data: reorder(program('Mine')) }];
    fake.upserts = [];
    expect(await sync()).toEqual({ status: 'ok', pushed: 0, pulled: 0 });
    expect(fake.upserts).toHaveLength(0);
  });

  it('keeps the local copy when both devices edited the same program (C4)', async () => {
    await givenBothSidesHave('Old');

    await db.programs.put(program('Mine'));
    fake.remote.programs = [{ id: 'p1', name: 'Theirs', data: reorder(program('Theirs')) }];

    const result = await sync();
    expect(result.status).toBe('ok');
    expect(result).toEqual({ status: 'ok', pushed: 1, pulled: 0 });

    // Local is untouched; the server's version is the one the trigger archives.
    expect((await db.programs.get('p1'))?.name).toBe('Mine');
    expect(fake.upserts[0].rows[0].name).toBe('Mine');
  });
});
