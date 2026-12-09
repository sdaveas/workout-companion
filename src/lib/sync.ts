import type { SupabaseClient } from '@supabase/supabase-js';
import type { Program } from '../engine/types';
import { db, type DeleteRow, type SessionRow } from '../storage/db';
import { listPrograms } from '../storage/programs';
import { loadAllSessions } from '../storage/sessions';
import { supabase } from './supabase';

/**
 * Supabase is a replica of IndexedDB, never the store: the screens only ever read
 * IndexedDB, so a sync that fails leaves the app stale, not broken.
 *
 * One pass is pull -> merge -> push the difference:
 *   1. read every local program and session;
 *   2. select every own server row (RLS scopes it to auth.uid(), C7);
 *   3. write locally the server rows this device has never seen, plus the rows the
 *      other device changed while this one did not (C3);
 *   4. upsert only the local rows whose copy differs. An unchanged row is never
 *      rewritten: every UPDATE archives the replaced version in `conflicts`, so
 *      rewriting everything would archive everything, every sync.
 *
 * "Changed" needs a third state, and it is the base map: `wc-sync-base` in
 * localStorage holds `canonical(data)` of the last version of each program this device
 * saw on the server, which makes "the server changed" and "I changed" decidable
 * without clocks. A program changed only on the server is applied here; changed only
 * here, it is pushed; changed on both, local wins. Sessions are immutable after
 * `finishedAt`, so they need no base and stay add-only.
 *
 * Conflict rule (C4): local wins on push. The version this device sends becomes the
 * server's copy, and the trigger in 0001_sync.sql keeps the one it replaced in
 * `conflicts` with its own `replaced_at`, so the loser is recoverable for 30 days.
 * `updated_at` is the server's clock and is never sent — a client cannot forge a
 * timestamp to win. Cost accepted by the mission (see Deviations in
 * docs/designs/sync/00-mission.md): only a same-row edit on both devices loses one
 * side, and the last device to push owns the server copy, not the later edit.
 *
 * Deletes (0002_deletes.sql) travel as tombstones, ahead of the merge: a row whose
 * key is tombstoned on either side is never pulled, never pushed and never
 * resurrected. Delete wins over an edit, and there is no undo across devices — a
 * tombstone is permanent, so re-creating a deleted id here would be undone by the
 * next pass on the other device.
 */

export type SyncResult =
  | { status: 'ok'; pushed: number; pulled: number; deleted: number }
  | { status: 'signed-out' }
  | { status: 'offline' }
  | { status: 'failed'; error: string };

export interface SyncState {
  status: 'idle' | 'syncing' | 'ok' | 'signed-out' | 'offline' | 'failed';
  lastSyncedAt: number | null;
  error: string | null;
}

let state: SyncState = { status: 'idle', lastSyncedAt: null, error: null };
const listeners = new Set<(next: SyncState) => void>();

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener(state);
}

/** What the account sheet shows. Never throws, never reads the clock. */
export function getLastSync(): SyncState {
  return state;
}

export function subscribeSync(listener: (next: SyncState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** jsonb does not preserve key order, so a plain stringify would call every row changed. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    const keys = Object.keys(row).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(row[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

interface RemoteRow {
  id: string;
  data: unknown;
  name?: string | null;
  started_at?: number | null;
}

/**
 * The server is a trust boundary: a row can come from a different app version, a
 * hand-edited table, or a half-written client. Only a row the importer would accept
 * is allowed into IndexedDB — the alternative is a crash on the Home screen, which is
 * exactly what an unvalidated `rls-probe` row did.
 */
function asProgram(value: unknown): Program | null {
  const row = value as Program | null;
  if (!row || typeof row.id !== 'string' || typeof row.raw !== 'string') return null;
  if (!Array.isArray(row.exercises) || !Array.isArray(row.scheduleDays)) return null;
  return row;
}

function asSession(value: unknown): SessionRow | null {
  const row = value as SessionRow | null;
  if (!row || typeof row.id !== 'string' || typeof row.startedAt !== 'number') return null;
  if (!row.state || typeof row.state !== 'object') return null;
  if (!Array.isArray(row.state.exerciseRecords)) return null;
  return row;
}

const BASE_KEY = 'wc-sync-base';

/** What the server held, per program, the last time this device looked. */
type Base = { programs: Record<string, string> };

function readBase(): Base {
  try {
    const raw = localStorage.getItem(BASE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Base>) : null;
    return { programs: parsed?.programs ?? {} };
  } catch {
    // Unreadable or no localStorage: everything looks changed, which is the safe side.
    return { programs: {} };
  }
}

function writeBase(base: Base): void {
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify(base));
  } catch {
    // Private mode or quota: the next pass just treats the rows as changed again.
  }
}

async function readRemote(client: SupabaseClient, table: 'programs' | 'sessions'): Promise<RemoteRow[]> {
  const columns = table === 'programs' ? 'id,name,data' : 'id,started_at,data';
  const { data, error } = await client.from(table).select(columns);
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data ?? []) as RemoteRow[];
}

/** The row as the server stores it: identity + the app's own object in `data`. */
function payload(table: 'programs' | 'sessions', data: Program | SessionRow) {
  return table === 'programs'
    ? { id: data.id, name: (data as Program).name, data }
    : { id: data.id, started_at: (data as SessionRow).startedAt, data };
}

async function push(client: SupabaseClient, table: 'programs' | 'sessions', rows: Array<Program | SessionRow>) {
  if (rows.length === 0) return;
  const { error } = await client
    .from(table)
    .upsert(rows.map((row) => payload(table, row)), { onConflict: 'user_id,id' });
  if (error) throw new Error(`${table}: ${error.message}`);
}

interface RemoteDelete {
  table_name: string;
  id: string;
  deleted_at?: string | null;
}

/** The server's tombstones. A row from another app version is dropped, not trusted. */
async function readRemoteDeletes(client: SupabaseClient): Promise<DeleteRow[]> {
  const { data, error } = await client.from('deletes').select('table_name,id,deleted_at');
  if (error) throw new Error(`deletes: ${error.message}`);
  const rows = (data ?? []) as RemoteDelete[];
  return rows
    .filter((row) => row.table_name === 'programs' || row.table_name === 'sessions')
    .filter((row) => typeof row.id === 'string')
    .map((row) => {
      const parsed = row.deleted_at ? Date.parse(row.deleted_at) : Number.NaN;
      return {
        id: `${row.table_name}:${row.id}`,
        table: row.table_name as 'programs' | 'sessions',
        rowId: row.id,
        deletedAt: Number.isFinite(parsed) ? parsed : Date.now(),
      };
    });
}

async function pushDeletes(client: SupabaseClient, rows: DeleteRow[]): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await client
    .from('deletes')
    .upsert(
      rows.map((row) => ({
        table_name: row.table,
        id: row.rowId,
        deleted_at: new Date(row.deletedAt).toISOString(),
      })),
      { onConflict: 'user_id,table_name,id' },
    );
  if (error) throw new Error(`deletes: ${error.message}`);

  // The tombstone is what makes the delete stick on every device; dropping the row
  // itself keeps the replica honest, so a client that has not learned about tombstones
  // yet (an older build) cannot pull the row back.
  for (const table of ['programs', 'sessions'] as const) {
    const ids = rows.filter((row) => row.table === table).map((row) => row.rowId);
    if (ids.length === 0) continue;
    const removed = await client.from(table).delete().in('id', ids);
    if (removed.error) throw new Error(`${table}: ${removed.error.message}`);
  }
}

async function pass(client: SupabaseClient): Promise<{ pushed: number; pulled: number; deleted: number }> {
  const [programs, sessions] = await Promise.all([listPrograms(), loadAllSessions()]);
  const [remotePrograms, remoteSessions] = await Promise.all([
    readRemote(client, 'programs'),
    readRemote(client, 'sessions'),
  ]);

  // Tombstones first: nothing below may pull, push or resurrect a deleted row.
  const localDeletes = await db.deletes.toArray();
  const remoteDeletes = await readRemoteDeletes(client);
  const localPrograms = new Map(programs.map((row) => [row.id, row]));
  const localSessions = new Map(sessions.map((row) => [row.id, row]));
  const base = readBase();

  const deleted = new Set([
    ...localDeletes.map((row) => row.id),
    ...remoteDeletes.map((row) => row.id),
  ]);
  const localDeleteKeys = new Set(localDeletes.map((row) => row.id));
  const remoteDeleteKeys = new Set(remoteDeletes.map((row) => row.id));

  // A tombstone sitting beside a live row is the one signal that the user saved this
  // program again after deleting it: `deleteProgram` removes the row, so a row that is
  // back means intent. That pair resurrects the id — both sides forget the delete — and
  // unknown to the base map, so the guard needs nothing but the two sets. A tombstone
  // with no row stays a delete (delete beats an edit, always).
  const resurrected = new Set(
    localDeletes
      .filter((row) => row.table === 'programs' && localPrograms.has(row.rowId))
      .map((row) => row.id),
  );
  const remoteResurrected = [...resurrected].filter((key) => remoteDeleteKeys.has(key));
  if (remoteResurrected.length > 0) {
    const { error } = await client
      .from('deletes')
      .delete()
      .eq('table_name', 'programs')
      .in('id', remoteResurrected.map((key) => key.slice('programs:'.length)));
    if (error) throw new Error(`deletes: ${error.message}`);
  }
  for (const key of resurrected) {
    deleted.delete(key);
    remoteDeleteKeys.delete(key);
  }

  // Deleted on another device: record it here and drop the row it names.
  const adoptDeletes = remoteDeletes.filter(
    (row) => !localDeleteKeys.has(row.id) && !resurrected.has(row.id),
  );
  // Deleted here: tell the server, or the other device would re-push it.
  const publishDeletes = localDeletes.filter(
    (row) => !remoteDeleteKeys.has(row.id) && !resurrected.has(row.id),
  );

  if (adoptDeletes.length > 0) {
    await db.transaction('rw', db.programs, db.sessions, db.deletes, async () => {
      await db.deletes.bulkPut(adoptDeletes);
      for (const row of adoptDeletes) {
        if (row.table === 'programs') await db.programs.delete(row.rowId);
        else await db.sessions.delete(row.rowId);
      }
    });
  }

  const nextBase: Base = { programs: { ...base.programs } };
  // Programs known here and on the server: three-way merge against the base map.
  const pulledPrograms: Program[] = [];
  const pushPrograms: Program[] = [];
  // A row that is tombstoned but still on the server came from a build that predicted
  // tombstones (or a hand edit): drop it here, so the replica does not keep carrying it.
  const stalePrograms: string[] = [];

  for (const remote of remotePrograms) {
    if (deleted.has('programs:' + remote.id)) {
      stalePrograms.push(remote.id);
      continue;
    }
    const local = localPrograms.get(remote.id);
    const remoteCanon = canonical(remote.data);
    const known = base.programs[remote.id];

    if (local === undefined) {
      // Never seen here: another device's row, so it lands locally.
      const program = asProgram(remote.data);
      if (program) {
        pulledPrograms.push(program);
        nextBase.programs[remote.id] = remoteCanon;
      }
      continue;
    }

    // No base yet (first pass after this upgrade): the server side counts as changed,
    // and "I changed" is a plain comparison against the server copy.
    const localCanon = canonical(local);
    const remoteChanged = known === undefined || known !== remoteCanon;
    const localChanged = known === undefined ? localCanon !== remoteCanon : known !== localCanon;

    if (remoteChanged && !localChanged) {
      // Changed on the server only: this is the phone's edit reaching the Mac.
      const program = asProgram(remote.data);
      if (program) {
        pulledPrograms.push(program);
        nextBase.programs[remote.id] = remoteCanon;
      }
    } else if (localChanged) {
      // Changed here, with or without a change there: local wins, the server archives.
      pushPrograms.push(local);
    }
    // Neither changed: not a write anywhere, so the conflict archive stays quiet.
  }

  // Rows only this device has: the server has never seen them.
  for (const local of programs) {
    if (deleted.has('programs:' + local.id)) continue;
    if (!remotePrograms.some((row) => row.id === local.id)) pushPrograms.push(local);
  }

  // Sessions are immutable after `finishedAt` and there is no base for them: a row
  // this device has never seen is the only thing that can arrive here.
  const pulledSessions = remoteSessions
    .filter((row) => !deleted.has('sessions:' + row.id))
    .filter((row) => !localSessions.has(row.id))
    .map((row) => asSession(row.data))
    .filter((row): row is SessionRow => row !== null);
  const pushSessions = sessions.filter((row) => {
    if (deleted.has('sessions:' + row.id)) return false;
    const remote = remoteSessions.find((r) => r.id === row.id);
    return !remote || canonical(remote.data) !== canonical(row);
  });

  await pushDeletes(client, publishDeletes);

  if (stalePrograms.length > 0) {
    const { error } = await client.from('programs').delete().in('id', stalePrograms);
    if (error) throw new Error(`programs: ${error.message}`);
  }

  const adoptedProgramDeletes = adoptDeletes.some((row) => row.table === 'programs');
  const adoptedSessionDeletes = adoptDeletes.some((row) => row.table === 'sessions');

  if (pulledPrograms.length > 0 || pulledSessions.length > 0) {
    await db.transaction('rw', db.programs, db.sessions, async () => {
      if (pulledPrograms.length > 0) await db.programs.bulkPut(pulledPrograms);
      if (pulledSessions.length > 0) await db.sessions.bulkPut(pulledSessions);
    });
    // The server's version is now what this device has seen.
    writeBase(nextBase);
  }

  // The screens read the stores, not Dexie, so they are reloaded before the caller
  // returns: that is what makes a session from the phone show up on this open (C3),
  // and what makes a row deleted on the phone leave this screen.
  if (pulledPrograms.length > 0 || adoptedProgramDeletes) {
    const { usePrograms } = await import('../store/programsStore');
    await usePrograms.getState().load();
  }
  if (pulledSessions.length > 0 || adoptedSessionDeletes) {
    const { useSession } = await import('../store/sessionStore');
    await useSession.getState().loadHistory();
  }

  if (pushPrograms.length > 0) {
    await push(client, 'programs', pushPrograms);
    // Only after the upsert succeeded: the base must never claim an edit reached the
    // server when it did not, or the next pass would pull the old copy over it.
    for (const row of pushPrograms) nextBase.programs[row.id] = canonical(row);
    writeBase(nextBase);
    // A resurrected id is settled once its row is on the server: the tombstone has done
    // its job and would otherwise undo the save again on the pass after this one.
    const settled = [...resurrected].filter((key) =>
      pushPrograms.some((row) => 'programs:' + row.id === key),
    );
    if (settled.length > 0) await db.deletes.bulkDelete(settled);
  }

  await push(client, 'sessions', pushSessions);

  return {
    pushed: pushPrograms.length + pushSessions.length,
    pulled: pulledPrograms.length + pulledSessions.length,
    deleted: adoptDeletes.length + publishDeletes.length,
  };
}

async function runOnce(): Promise<SyncResult> {
  // No project configured: nothing to talk to, and nothing was called (C8).
  const client = supabase;
  if (!client) return { status: 'signed-out' };

  // Before auth, so an offline start does not try to renew a token it cannot renew.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { status: 'offline' };

  try {
    // A local read of the persisted session; with none stored, no request is made.
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (!data.session?.user) return { status: 'signed-out' };

    setState({ status: 'syncing', error: null });
    const { pushed, pulled, deleted } = await pass(client);
    setState({ status: 'ok', lastSyncedAt: Date.now(), error: null });
    return { status: 'ok', pushed, pulled, deleted };
  } catch (err) {
    // A one-line message for the sheet; the caller is never given a throw.
    const error = err instanceof Error ? err.message : String(err);
    setState({ status: 'failed', error });
    return { status: 'failed', error };
  }
}

let inFlight: Promise<SyncResult> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

/** One sync at a time; a trigger that arrives mid-sync schedules exactly one more pass. */
export function sync(): Promise<SyncResult> {
  if (inFlight) {
    again = true;
    return inFlight;
  }
  const run = (async () => {
    try {
      let result: SyncResult = { status: 'signed-out' };
      let rounds = 0;
      do {
        again = false;
        result = await runOnce();
        rounds += 1;
      } while (again && rounds < 3);
      return result;
    } finally {
      inFlight = null;
    }
  })();
  inFlight = run;
  return run;
}

/** Debounced trigger for after a session write: many writes, one sync. */
export function scheduleSync(delayMs = 2000): void {
  if (!supabase) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (timer != null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void sync();
  }, delayMs);
}
