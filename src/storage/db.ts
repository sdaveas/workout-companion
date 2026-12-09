import Dexie, { type Table } from 'dexie';
import type { Program, WorkoutState, WorkoutStatus } from '../engine/types';

export interface SessionRow {
  id: string;
  stateVersion: 1;
  programId: string;
  programName: string;
  status: WorkoutStatus;
  startedAt: number;
  finishedAt: number | null;
  state: WorkoutState;
}

export interface SettingRow {
  key: 'activeSessionId' | 'lastSessionId';
  value: string;
}

/** A tombstone: the row is gone here, and the server must not hand it back. */
export interface DeleteRow {
  /** `${table}:${rowId}` — the Dexie primary key. */
  id: string;
  table: 'programs' | 'sessions';
  rowId: string;
  deletedAt: number;
}

class WorkoutDB extends Dexie {
  programs!: Table<Program, string>;
  sessions!: Table<SessionRow, string>;
  settings!: Table<SettingRow, string>;
  deletes!: Table<DeleteRow, string>;

  constructor() {
    super('workout-companion');
    this.version(1).stores({
      programs: 'id, name',
      sessions: 'id, programId, status, startedAt, finishedAt',
      settings: 'key',
    });
    // v2 only adds a store: Dexie keeps the v1 stores as they are.
    this.version(2).stores({
      deletes: 'id',
    });
  }
}

export const db = new WorkoutDB();
export type { Program };
