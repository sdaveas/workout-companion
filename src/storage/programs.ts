import { db } from './db';
import type { Program, Weekday } from '../engine/types';

export class DuplicateProgramId extends Error {
  constructor(public readonly id: string) {
    super(`A program with id "${id}" already exists.`);
  }
}

/** Programs saved before a workout could hold more than one day carry a single `scheduleDay`. */
type StoredProgram = Program & { scheduleDay?: Weekday | null; scheduleDays?: Weekday[] };

function withDays(row: StoredProgram): Program {
  if (Array.isArray(row.scheduleDays)) return row;
  const { scheduleDay, ...rest } = row;
  return { ...rest, scheduleDays: scheduleDay ? [scheduleDay] : [] };
}

export async function saveProgram(program: Program, opts: { replace?: boolean } = {}) {
  await db.transaction('rw', db.programs, async () => {
    const existing = await db.programs.get(program.id);
    if (existing && !opts.replace) throw new DuplicateProgramId(program.id);
    await db.programs.put(program);
    // A tombstone for this id is deliberately left alone: a tombstone beside a live row
    // is how the sync tells "saved again after deleting" (resurrect) from "deleted on the
    // other device" (gone). It is removed once the row reaches the server.
  });
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('wc:data-changed'));
}

export async function listPrograms(): Promise<Program[]> {
  const rows = (await db.programs.toArray()) as StoredProgram[];
  return rows.map(withDays);
}

export async function getProgram(id: string): Promise<Program | undefined> {
  const row = (await db.programs.get(id)) as StoredProgram | undefined;
  return row && withDays(row);
}

export async function deleteProgram(id: string): Promise<void> {
  await db.transaction('rw', db.programs, db.deletes, async () => {
    await db.programs.delete(id);
    // The tombstone is what stops the next sync pulling the row back from the server.
    await db.deletes.put({ id: 'programs:' + id, table: 'programs', rowId: id, deletedAt: Date.now() });
  });
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('wc:data-changed'));
}
