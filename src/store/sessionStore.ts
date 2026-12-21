import { create } from 'zustand';
import { createSession } from '../engine/create';
import { newSessionId } from '../engine/ids';
import { reduce } from '../engine/reduce';
import type { SessionRow } from '../storage/db';
import { getProgram } from '../storage/programs';
import {
  clearSetting,
  deleteSession,
  loadHistory,
  loadSession,
  saveSession,
  writeSnapshot,
} from '../storage/sessions';
import { recoverSession } from '../storage/recovery';
import type { WorkoutAction, WorkoutEvent, WorkoutState } from '../engine/types';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

interface SessionStore {
  state: WorkoutState | null;
  error: string | null;
  history: SessionRow[];
  busy: boolean;
  restoring: boolean;

  /** Load a program into a `ready` session — nothing is written until START. */
  prepareWorkout: (programId: string) => Promise<boolean>;
  startWorkout: () => void;
  dispatch: (action: WorkoutAction) => void;
  editStored: (sessionId: string, action: WorkoutAction) => Promise<WorkoutState | null>;
  recover: () => Promise<void>;
  loadHistory: () => Promise<void>;
  removeSession: (id: string) => Promise<void>;
  clearError: () => void;
  reset: () => void;
  /** Throw the current session away and start the same program again from set one. */
  restart: () => void;
}

export const useSession = create<SessionStore>((set, get) => ({
  state: null,
  error: null,
  history: [],
  busy: false,
  restoring: true,

  async prepareWorkout(programId) {
    set({ busy: true });
    try {
      const program = await getProgram(programId);
      if (!program) throw new Error('Program not found.');
      set({ state: createSession(program, Date.now(), newSessionId()), error: null, busy: false });
      return true;
    } catch (err) {
      set({ error: message(err), busy: false });
      return false;
    }
  },

  startWorkout() {
    get().dispatch({ type: 'START' });
    // Auto is always on: every session runs the stage clocks from the first set.
    get().dispatch({ type: 'START_AUTO' });
  },

  dispatch(action) {
    const prev = get().state;
    if (!prev) return;

    let next: WorkoutState;
    try {
      next = reduce(prev, { ...action, now: Date.now() } as WorkoutEvent);
    } catch (err) {
      set({ error: message(err) });
      return;
    }

    set({ state: next, error: null });
    writeSnapshot(next);
    void saveSession(next).catch((err) => set({ error: `Not saving: ${message(err)}` }));
  },

  /** Annotate a session that is no longer the live one (e.g. opened from history). */
  async editStored(sessionId, action) {
    try {
      const row = await loadSession(sessionId);
      if (!row) return null;
      const next = reduce(row.state, { ...action, now: Date.now() } as WorkoutEvent);
      await saveSession(next);
      if (get().state?.sessionId === sessionId) set({ state: next });
      return next;
    } catch (err) {
      set({ error: message(err) });
      return null;
    }
  },

  /** Startup: pick up the active session, if any. Never overwrites one. */
  async recover() {
    if (get().state) {
      set({ restoring: false });
      return;
    }
    try {
      const found = await recoverSession();
      if (found.kind === 'restored') {
        let state = found.row.state;
        // Older sessions saved in manual mode join the always-on auto session.
        if (
          state.mode !== 'auto' &&
          (state.status === 'exercise_active' ||
            state.status === 'resting' ||
            state.status === 'exercise_complete')
        ) {
          try {
            state = reduce(state, { type: 'START_AUTO', now: Date.now() });
            void saveSession(state).catch(() => undefined);
          } catch {
            // Keep the recovered state as-is if it cannot be armed.
          }
        }
        set({ state, error: null, restoring: false });
        return;
      }
      if (found.kind === 'stale') {
        await clearSetting('activeSessionId');
      }
      if (found.kind === 'corrupt') {
        set({
          error: `A saved session could not be recovered (${found.reason}). It is still in storage; starting a workout begins a new session.`,
        });
      }
      set({ restoring: false });
    } catch (err) {
      set({ error: `Could not open saved sessions: ${message(err)}`, restoring: false });
    }
  },

  async loadHistory() {
    try {
      set({ history: await loadHistory() });
    } catch (err) {
      set({ error: message(err) });
    }
  },

  async removeSession(id) {
    try {
      await deleteSession(id);
      set({ history: await loadHistory() });
    } catch (err) {
      set({ error: message(err) });
    }
  },

  clearError: () => set({ error: null }),
  reset: () => set({ state: null, error: null }),

  restart() {
    const prev = get().state;
    if (!prev) return;
    // Land back on the preview screen, not on the first set: a restart is a fresh
    // start, and Start is the same button it was the first time. Nothing is written
    // until that button is pressed, exactly like prepareWorkout.
    void deleteSession(prev.sessionId).catch(() => undefined);
    set({ state: createSession(prev.program, Date.now(), newSessionId()), error: null });
  },
}));
