import { draftFor } from './ids';
import { InvalidArgument, InvalidTransition } from './errors';
import { autoRemainingMs, clearedStage, rebaseStage, stageClock } from './auto';
import { rebaseRest, remainingMs, restartRest } from './rest';
import { setBudgetSeconds } from './tempo';
import type {
  SetRecord,
  UndoEntry,
  WorkoutEvent,
  WorkoutState,
  WorkoutStatus,
} from './types';

const UNDO_LIMIT = 10;

function strip(s: WorkoutState): UndoEntry {
  const { program: _program, undoStack: _undoStack, ...rest } = s;
  return rest;
}

function withUndo(s: WorkoutState): UndoEntry[] {
  return [...s.undoStack, strip(s)].slice(-UNDO_LIMIT);
}

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

function checkReps(reps: unknown): number {
  if (!isInt(reps) || reps < 0) throw new InvalidArgument('Reps must be a non-negative integer.');
  return reps;
}

function checkWeight(w: unknown): number | null {
  if (w == null) return null;
  if (typeof w !== 'number' || !Number.isFinite(w) || w < 0)
    throw new InvalidArgument('Weight must be a non-negative number.');
  return w;
}

function currentSets(s: WorkoutState): SetRecord[] {
  return s.exerciseRecords[s.currentExerciseIndex].sets;
}

function currentExercise(s: WorkoutState) {
  return s.program.exercises[s.currentExerciseIndex];
}

/** The other hand of a per-hand set: left's mate is the row after, right's the row before. */
function handMate(sets: SetRecord[], index: number): number | null {
  const side = sets[index]?.side;
  if (side === 'left') {
    return sets[index + 1]?.side === 'right' ? index + 1 : null;
  }
  if (side === 'right') {
    return sets[index - 1]?.side === 'left' ? index - 1 : null;
  }
  return null;
}

function clearedRest(): Pick<
  WorkoutState,
  'restStartedAt' | 'restDurationMs' | 'restPausedMs'
> {
  return { restStartedAt: null, restDurationMs: 0, restPausedMs: null };
}

function inStatus(s: WorkoutState, allowed: WorkoutStatus[]): boolean {
  return allowed.includes(s.status);
}

export function reduce(state: WorkoutState, e: WorkoutEvent): WorkoutState {
  const next = handle(state, e);
  if (!next) throw new InvalidTransition(state.status, e.type);
  return { ...next, updatedAt: e.now };
}

function handle(s: WorkoutState, e: WorkoutEvent): WorkoutState | null {
  switch (e.type) {
    case 'START':
      return s.status === 'ready' ? start(s, e) : null;

    case 'COMPLETE_SET':
      return inStatus(s, ['exercise_active']) ? completeSet(s, e) : null;

    case 'SKIP_SET':
      return inStatus(s, ['exercise_active']) ? skipSet(s, e) : null;

    case 'REPEAT_SET':
      return inStatus(s, ['exercise_active', 'resting', 'exercise_complete'])
        ? repeatSet(s, e)
        : null;

    case 'SET_PER_HAND':
      return inStatus(s, ['ready', 'exercise_active', 'resting', 'paused'])
        ? setPerHand(s, e)
        : null;

    case 'UPDATE_SET_RESULT':
      return inStatus(s, ['exercise_active', 'resting', 'exercise_complete', 'completed'])
        ? updateSetResult(s, e)
        : null;

    case 'SET_DRAFT':
      // Allowed during the break too: the next set's reps are decided while resting.
      return inStatus(s, ['exercise_active', 'resting']) ? setDraft(s, e) : null;

    case 'SET_EXERCISE_RESULT':
      return inStatus(s, ['exercise_active', 'resting', 'exercise_complete', 'completed'])
        ? setExerciseResult(s, e)
        : null;

    case 'PAUSE':
      return inStatus(s, ['exercise_active', 'resting', 'exercise_complete']) ? pause(s, e) : null;

    case 'RESUME':
      return s.status === 'paused' ? resume(s, e) : null;

    case 'ADJUST_REST':
      return inStatus(s, ['resting', 'exercise_complete']) ? adjustRest(s, e) : null;

    case 'RESTART_REST':
      return inStatus(s, ['resting', 'exercise_complete']) ? restart(s, e) : null;

    case 'START_AUTO':
      return inStatus(s, ['exercise_active', 'resting', 'exercise_complete'])
        ? startAuto(s, e.now)
        : null;

    case 'STOP_AUTO':
      return inStatus(s, ['exercise_active', 'resting', 'exercise_complete'])
        ? { ...s, mode: 'manual', ...clearedStage() }
        : null;

    case 'EXTEND_STAGE':
      return s.status === 'exercise_active' && s.mode === 'auto' && s.stageStartedAt != null
        ? { ...s, ...rebaseStage(s, e.now, e.seconds) }
        : null;

    case 'REST_DONE':
      return s.status === 'resting' && remainingMs(s, e.now) === 0 ? beginSet(s, e.now) : null;

    case 'SKIP_REST':
      return inStatus(s, ['resting']) ? beginSet(s, e.now) : null;

    case 'NEXT_EXERCISE':
      return inStatus(s, ['exercise_complete']) ? nextExercise(s, e) : null;

    case 'SKIP_EXERCISE':
      return inStatus(s, ['exercise_active', 'resting']) ? skipExercise(s, e) : null;

    case 'FINISH':
      return inStatus(s, ['exercise_active', 'resting', 'paused', 'exercise_complete'])
        ? finish(s, e)
        : null;

    case 'UNDO':
      return inStatus(s, ['exercise_active', 'resting', 'exercise_complete'])
        ? undo(s, e.now)
        : null;

    case 'SET_RPE':
      return s.status === 'completed' ? setRpe(s, e) : null;

    case 'SET_NOTES':
      return s.status === 'completed' ? { ...s, notes: e.notes.slice(0, 2000) } : null;

    case 'ABANDON':
      return inStatus(s, ['exercise_active', 'resting', 'paused', 'exercise_complete'])
        ? abandon(s, e)
        : null;
  }
}

function start(s: WorkoutState, e: { now: number }): WorkoutState {
  return { ...s, status: 'exercise_active', startedAt: e.now };
}

function startAuto(s: WorkoutState, now: number): WorkoutState {
  return {
    ...s,
    mode: 'auto',
    // A rest that is already running keeps its clock and starts advancing on its own.
    ...(s.status === 'exercise_active'
      ? stageClock('auto', currentExercise(s), now)
      : clearedStage()),
  };
}

function completeSet(
  s: WorkoutState,
  e: Extract<WorkoutEvent, { type: 'COMPLETE_SET' }>,
): WorkoutState {
  const exercise = currentExercise(s);
  const index = s.currentSetIndex;
  const sets = currentSets(s);
  const mate = handMate(sets, index);
  // Both hands share one rep count: the right hand always takes the left's number.
  const leftReps = mate != null && sets[mate].side === 'left' && sets[mate].actualReps != null
    ? sets[mate].actualReps
    : null;
  const reps = leftReps ?? checkReps(e.reps);
  const weightKg = checkWeight(e.weightKg);

  const updatedSets = sets.map((set, i) =>
    i === index
      ? { ...set, actualReps: reps, actualWeightKg: weightKg, completed: true, completedAt: e.now }
      : set,
  );
  const records = s.exerciseRecords.map((r, i) => (i === s.currentExerciseIndex ? { ...r, sets: updatedSets } : r));
  const moreSets = index + 1 < sets.length;

  // Left hand done → the right hand follows immediately; the break comes after both.
  const betweenHands = sets[index].side === 'left';
  const rest =
    exercise.restSeconds > 0 && !betweenHands
      ? { restStartedAt: e.now, restDurationMs: exercise.restSeconds * 1000, restPausedMs: null, restCount: s.restCount + 1 }
      : clearedRest();

  if (!moreSets) {
    // The break after the last set of an exercise is the break before the next one.
    // The last exercise of the program has nowhere to go, so it gets no clock at all.
    const lastOfProgram = s.currentExerciseIndex >= s.program.exercises.length - 1;
    const transition =
      !lastOfProgram && exercise.nextRestSeconds > 0
        ? {
            restStartedAt: e.now,
            restDurationMs: exercise.nextRestSeconds * 1000,
            restPausedMs: null,
            restCount: s.restCount + 1,
          }
        : clearedRest();
    return {
      ...s,
      exerciseRecords: records.map((r, i) =>
        i === s.currentExerciseIndex ? { ...r, completedAt: e.now } : r,
      ),
      undoStack: withUndo(s),
      status: 'exercise_complete',
      draft: null,
      ...transition,
      ...clearedStage(),
    };
  }

  const stage = rest.restStartedAt != null ? clearedStage() : stageClock(s.mode, exercise, e.now);

  return {
    ...s,
    exerciseRecords: records,
    undoStack: withUndo(s),
    currentSetIndex: index + 1,
    // The next set starts from what was just lifted, not the prescription: a weight
    // bumped on set 1 should not need bumping again on every set after it.
    draft: { reps, weightKg },
    status: rest.restStartedAt != null ? 'resting' : 'exercise_active',
    ...rest,
    ...stage,
  };
}

/**
 * One more set of the current exercise, as a fresh row after the last one recorded.
 *
 * Same action for two wishes: the set was logged as one when it should have been two
 * hands, or the session simply wants another set. The new rows start uncompleted, and
 * the program stays untouched — the session records what was actually done.
 */
function repeatSet(s: WorkoutState, e: { now: number }): WorkoutState {
  const exercise = currentExercise(s);
  const record = s.exerciseRecords[s.currentExerciseIndex];
  const sets = record.sets;
  if (sets.length === 0) throw new InvalidTransition(s.status, 'REPEAT_SET');

  // On exercise_complete the index already sits on the last set, which is the one to repeat.
  const template = sets[Math.min(s.currentSetIndex, sets.length - 1)];
  const nextNumber = Math.max(...sets.map((x) => x.setNumber)) + 1;
  // A one-hand exercise records one row per hand, so a repeat adds a left and a right.
  const sides = exercise.perHand ? (['left', 'right'] as const) : ([null] as const);
  const rows = sides.map((side, i) => ({
    setNumber: nextNumber + i,
    side,
    targetReps: template.targetReps,
    targetWeightKg: template.targetWeightKg,
    actualReps: null,
    actualWeightKg: null,
    completed: false,
    skipped: false,
    completedAt: null,
  }));

  return {
    ...s,
    exerciseRecords: s.exerciseRecords.map((r, i) =>
      i === s.currentExerciseIndex
        ? {
            ...r,
            sets: [...sets, ...rows],
            completedAt: null,
            skipped: false,
            skippedAt: null,
          }
        : r,
    ),
    currentSetIndex: sets.length,
    draft: draftFor(exercise),
    undoStack: withUndo(s),
    status: 'exercise_active',
    ...clearedRest(),
    ...stageClock(s.mode, exercise, e.now),
  };
}

/**
 * Switch the current exercise between one row per set and a left/right pair per set
 * without touching the saved program. Completed rows are converted with it, and the
 * cursor keeps its place so the break still leads into the same set.
 */
function setPerHand(
  s: WorkoutState,
  e: Extract<WorkoutEvent, { type: 'SET_PER_HAND' }>,
): WorkoutState {
  const exercise = currentExercise(s);
  const record = s.exerciseRecords[s.currentExerciseIndex];
  if (!exercise || !record) throw new InvalidArgument('No current exercise.');
  if (s.status === 'paused' && s.pausedFrom === 'exercise_complete')
    throw new InvalidTransition(s.status, 'SET_PER_HAND');
  if (record.completedAt != null)
    throw new InvalidArgument('That exercise is already finished.');
  if (exercise.perHand === e.perHand) return s;

  const oldSets = record.sets;
  let sets: SetRecord[];
  let currentSetIndex: number;

  if (e.perHand) {
    sets = oldSets.flatMap((row, i) => [
      { ...row, setNumber: i * 2 + 1, side: 'left' as const },
      { ...row, setNumber: i * 2 + 2, side: 'right' as const },
    ]);
    currentSetIndex = Math.min(s.currentSetIndex * 2, sets.length);
  } else {
    sets = [];
    for (let i = 0; i < oldSets.length; i += 2) {
      const left = oldSets[i];
      const right = oldSets[i + 1];
      const pair = right ? [left, right] : [left];
      const completed = pair.every((x) => x.completed);
      const skipped = pair.every((x) => x.skipped);
      const lastDone = [...pair].reverse().find((x) => x.completed) ?? left;
      const lastTimed = [...pair].reverse().find((x) => x.completedAt != null);
      sets.push({
        ...left,
        setNumber: i / 2 + 1,
        side: null,
        actualReps: completed ? (lastDone.actualReps ?? left.actualReps) : null,
        actualWeightKg: completed ? (lastDone.actualWeightKg ?? left.actualWeightKg) : null,
        completed,
        skipped: skipped && !completed,
        completedAt: completed || skipped ? (lastTimed?.completedAt ?? left.completedAt) : null,
      });
    }
    currentSetIndex = Math.min(Math.floor(s.currentSetIndex / 2), Math.max(0, sets.length - 1));
  }

  const nextExercise = { ...exercise, perHand: e.perHand };
  const stage =
    s.status === 'exercise_active' && s.mode === 'auto'
      ? stageClock('auto', nextExercise, e.now)
      : s.status === 'paused' && s.pausedFrom === 'exercise_active' && s.mode === 'auto'
        ? { stagePausedMs: setBudgetSeconds(nextExercise) * 1000 }
        : {};

  return {
    ...s,
    program: {
      ...s.program,
      exercises: s.program.exercises.map((ex, i) => (i === s.currentExerciseIndex ? nextExercise : ex)),
    },
    exerciseRecords: s.exerciseRecords.map((r, i) =>
      i === s.currentExerciseIndex ? { ...r, sets } : r,
    ),
    currentSetIndex,
    ...stage,
  };
}

function skipSet(s: WorkoutState, e: { now: number }): WorkoutState {
  const index = s.currentSetIndex;
  const sets = currentSets(s);
  const exercise = currentExercise(s);
  // A "set" of a one-hand movement is both hands, so one skip clears both rows.
  const last = exercise.perHand && sets[index].side === 'left' ? index + 1 : index;
  const updatedSets = sets.map((set, i) =>
    i >= index && i <= last ? { ...set, skipped: true, completedAt: e.now } : set,
  );
  const records = s.exerciseRecords.map((r, i) =>
    i === s.currentExerciseIndex ? { ...r, sets: updatedSets } : r,
  );
  const moreSets = last + 1 < sets.length;

  if (!moreSets) {
    return {
      ...s,
      exerciseRecords: records.map((r, i) =>
        i === s.currentExerciseIndex ? { ...r, skipped: true, skippedAt: e.now } : r,
      ),
      undoStack: withUndo(s),
      status: 'exercise_complete',
      draft: null,
      ...clearedRest(),
      ...clearedStage(),
    };
  }

  return {
    ...s,
    exerciseRecords: records,
    undoStack: withUndo(s),
    currentSetIndex: last + 1,
    draft: draftFor(exercise),
    status: 'exercise_active',
    ...clearedRest(),
    ...stageClock(s.mode, exercise, e.now),
  };
}

function updateSetResult(
  s: WorkoutState,
  e: Extract<WorkoutEvent, { type: 'UPDATE_SET_RESULT' }>,
): WorkoutState {
  const record = s.exerciseRecords[e.exerciseIndex];
  if (!record) throw new InvalidArgument(`No exercise at index ${e.exerciseIndex}.`);
  const set = record.sets[e.setNumber - 1];
  if (!set) throw new InvalidArgument(`No set ${e.setNumber} in that exercise.`);
  if (!set.completed && !set.skipped)
    throw new InvalidArgument(`Set ${e.setNumber} has not been recorded yet.`);

  const reps = checkReps(e.reps);
  const weightKg = checkWeight(e.weightKg);
  const pair = handMate(record.sets, e.setNumber - 1);

  return {
    ...s,
    exerciseRecords: s.exerciseRecords.map((r, i) =>
      i === e.exerciseIndex
        ? {
            ...r,
            sets: r.sets.map((x, j) =>
              j === e.setNumber - 1
                ? { ...x, actualReps: reps, actualWeightKg: weightKg }
                : j === pair
                  ? { ...x, actualReps: reps }
                  : x,
            ),
          }
        : r,
    ),
  };
}

function setDraft(
  s: WorkoutState,
  e: Extract<WorkoutEvent, { type: 'SET_DRAFT' }>,
): WorkoutState {
  const reps = checkReps(e.reps);
  const weightKg = checkWeight(e.weightKg);
  // Bumping reps on the right hand is a correction for the pair: carry it back to the
  // left row already logged for this set.
  const sets = currentSets(s);
  const mate = handMate(sets, s.currentSetIndex);
  const exerciseRecords =
    mate != null && sets[mate].side === 'left'
      ? s.exerciseRecords.map((r, i) =>
          i === s.currentExerciseIndex
            ? {
                ...r,
                sets: r.sets.map((x, j) => (j === mate ? { ...x, actualReps: reps } : x)),
              }
            : r,
        )
      : s.exerciseRecords;
  return { ...s, draft: { reps, weightKg }, exerciseRecords };
}

function pause(s: WorkoutState, e: { now: number }): WorkoutState {
  if (s.status === 'resting' || s.status === 'exercise_complete') {
    return {
      ...s,
      status: 'paused',
      pausedFrom: s.status,
      pausedAt: e.now,
      // No rest clock at all (a 0-second break, a skipped exercise) → nothing to freeze.
      restPausedMs: s.restStartedAt == null ? null : remainingMs(s, e.now),
      restStartedAt: null,
    };
  }
  return {
    ...s,
    status: 'paused',
    pausedFrom: 'exercise_active',
    pausedAt: e.now,
    stagePausedMs: s.mode === 'auto' ? autoRemainingMs(s, e.now) : null,
    stageStartedAt: null,
    stageDurationMs: 0,
  };
}

function resume(s: WorkoutState, e: { now: number }): WorkoutState {
  const pausedMs = s.pausedAt == null ? 0 : e.now - s.pausedAt;
  const base = {
    ...s,
    pausedAt: null,
    totalPausedMs: s.totalPausedMs + pausedMs,
  };
  if (s.pausedFrom === 'resting' || s.pausedFrom === 'exercise_complete') {
    const hadRest = s.restPausedMs != null;
    return {
      ...base,
      status: s.pausedFrom,
      pausedFrom: null,
      restStartedAt: hadRest ? e.now : null,
      restDurationMs: s.restPausedMs ?? 0,
      restPausedMs: null,
    };
  }
  const stage =
    s.mode === 'auto' && s.stagePausedMs != null
      ? { stageStartedAt: e.now, stageDurationMs: s.stagePausedMs, stagePausedMs: null }
      : clearedStage();
  return { ...base, status: 'exercise_active', pausedFrom: null, ...stage };
}

/**
 * Remember the rest the user actually took, so the summary can offer to keep it.
 * Only sane values: a rest rebased to nothing is not a preference.
 */
function rememberRest(s: WorkoutState, restDurationMs: number): WorkoutState {
  if (!Number.isFinite(restDurationMs) || restDurationMs <= 0) return s;
  // ponytail: a transition break is not the exercise's set rest; feeding it back would
  // make the summary rewrite rest_seconds (programUpdate) from a break the user adjusted.
  if (s.status === 'exercise_complete') return s;
  const restUsed = [...(s.restUsed ?? s.program.exercises.map((e) => e.restSeconds))];
  const seconds = Math.round(restDurationMs / 1000);
  if (restUsed[s.currentExerciseIndex] === seconds) return s;
  restUsed[s.currentExerciseIndex] = seconds;
  return { ...s, restUsed };
}

function adjustRest(s: WorkoutState, e: Extract<WorkoutEvent, { type: 'ADJUST_REST' }>): WorkoutState {
  const rest = rebaseRest(s, e.now, e.seconds);
  return rememberRest({ ...s, ...rest }, rest.restDurationMs);
}

function restart(s: WorkoutState, e: { now: number }): WorkoutState {
  const exercise = currentExercise(s);
  // On the exercise break the clock is the transition, not the between-set rest.
  const prescribed =
    s.status === 'exercise_complete' ? exercise.nextRestSeconds : exercise.restSeconds;
  if (prescribed === 0) return s;
  const rest = restartRest(s, e.now, prescribed);
  return rememberRest({ ...s, ...rest }, rest.restDurationMs);
}

function beginSet(s: WorkoutState, now: number): WorkoutState {
  return {
    ...s,
    status: 'exercise_active',
    ...clearedRest(),
    ...stageClock(s.mode, currentExercise(s), now),
  };
}

function nextExercise(s: WorkoutState, e: { now: number }): WorkoutState {
  const last = s.currentExerciseIndex === s.program.exercises.length - 1;
  if (last) {
    return {
      ...s,
      status: 'completed',
      finishedAt: e.now,
      endedEarly: false,
      undoStack: withUndo(s),
      ...clearedRest(),
      ...clearedStage(),
    };
  }
  const nextIndex = s.currentExerciseIndex + 1;
  return {
    ...s,
    status: 'exercise_active',
    currentExerciseIndex: nextIndex,
    currentSetIndex: 0,
    draft: draftFor(s.program.exercises[nextIndex]),
    undoStack: withUndo(s),
    ...clearedRest(),
    ...stageClock(s.mode, s.program.exercises[nextIndex], e.now),
  };
}

function skipExercise(s: WorkoutState, e: { now: number }): WorkoutState {
  const records = s.exerciseRecords.map((r, i) =>
    i === s.currentExerciseIndex
      ? {
          ...r,
          skipped: true,
          skippedAt: e.now,
          sets: r.sets.map((set) => (set.completed ? set : { ...set, skipped: true, completedAt: e.now })),
        }
      : r,
  );
  return {
    ...s,
    exerciseRecords: records,
    undoStack: withUndo(s),
    status: 'exercise_complete',
    draft: null,
    ...clearedRest(),
    ...clearedStage(),
  };
}

function finish(s: WorkoutState, e: { now: number }): WorkoutState {
  const records = s.exerciseRecords.map((r, i) => {
    if (i < s.currentExerciseIndex) return r;
    const from = i === s.currentExerciseIndex ? s.currentSetIndex : 0;
    const sets = r.sets.map((set, j) => (j >= from && !set.completed ? { ...set, skipped: true, completedAt: e.now } : set));
    const anySkipped = sets.some((set) => set.skipped);
    return { ...r, sets, skipped: r.skipped || anySkipped };
  });

  return {
    ...s,
    exerciseRecords: records,
    status: 'completed',
    finishedAt: e.now,
    pausedAt: null,
    pausedFrom: null,
    endedEarly: records.some((r) => r.sets.some((set) => !set.completed)),
    draft: null,
    undoStack: withUndo(s),
    ...clearedRest(),
    ...clearedStage(),
  };
}

/**
 * Undo is a manual correction: the restored stage may have no clock, a spent clock
 * or an expired rest, any of which would make the driver fire 250 ms later.
 *
 * Auto is the user's preference, not a property of the set, so undo keeps it on and
 * re-arms a fresh clock instead of dropping to manual. A restored break gets a fresh
 * clock for the same reason, so neither is a ghost that has already expired.
 */
function undo(s: WorkoutState, now: number): WorkoutState | null {
  const entry = s.undoStack.at(-1);
  if (!entry) return null;
  const restored = {
    ...entry,
    program: s.program,
    undoStack: s.undoStack.slice(0, -1),
    ...clearedStage(),
  };
  if (restored.restStartedAt != null) restored.restStartedAt = now;
  if (restored.status === 'exercise_active' && restored.mode === 'auto') {
    Object.assign(restored, stageClock('auto', currentExercise(restored), now));
  }
  return restored;
}

/**
 * "That last exercise was 4 sets of 12, not 3 of 10" — fixed up during its break.
 *
 * Only a finished exercise can be corrected, and only its own rows: logged sets take
 * the new number, extra sets are logged as done at that count, dropped ones go.
 * Nothing here touches the program or the next exercise. No undo entry: one tap of a
 * stepper is not a step, and ten of them would bury the step that logged the set.
 */
function setExerciseResult(s: WorkoutState, e: Extract<WorkoutEvent, { type: 'SET_EXERCISE_RESULT' }>): WorkoutState {
  const record = s.exerciseRecords[e.exerciseIndex];
  const exercise = s.program.exercises[e.exerciseIndex];
  if (!record || !exercise) throw new InvalidArgument('No such exercise.');
  // During a workout only a finished exercise has a result to correct; on the
  // summary any exercise with logged sets can be corrected, even after an early end.
  const hasResult =
    record.completedAt != null ||
    (s.status === 'completed' && record.sets.some((set) => set.completed));
  if (!hasResult) throw new InvalidArgument('That exercise is not finished.');

  const reps = checkReps(e.reps);
  if (reps > 100) throw new InvalidArgument('Reps must be 0 to 100.');
  if (!isInt(e.sets) || e.sets < 1 || e.sets > 20) {
    throw new InvalidArgument('Sets must be 1 to 20.');
  }
  const repsBySet = (e.repsBySet ?? Array.from({ length: e.sets }, () => reps)).map((value) => {
    const checked = checkReps(value);
    if (checked > 100) throw new InvalidArgument('Reps must be 0 to 100.');
    return checked;
  });
  if (repsBySet.length !== e.sets) {
    throw new InvalidArgument('Expected one rep count per set.');
  }

  // A per-hand exercise logs one row per hand, so its set count is a row pair.
  const factor = exercise.perHand ? 2 : 1;
  const repsFor = (row: number) => repsBySet[Math.floor(row / factor)] ?? reps;
  const rows: SetRecord[] = Array.from({ length: e.sets * factor }, (_, n) => {
    const old = record.sets[n];
    const setReps = repsFor(n);
    // A skipped set is not a set that was done: it keeps its own row.
    if (old) return old.skipped ? old : { ...old, actualReps: setReps };
    return {
      setNumber: n + 1,
      side: exercise.perHand ? ((n % 2 === 0 ? 'left' : 'right') as 'left' | 'right') : null,
      targetReps: { min: setReps, max: setReps },
      targetWeightKg: exercise.weightKg,
      actualReps: setReps,
      actualWeightKg: exercise.weightKg,
      completed: true,
      skipped: false,
      completedAt: e.now,
    };
  });

  return {
    ...s,
    exerciseRecords: s.exerciseRecords.map((r, i) => (i === e.exerciseIndex ? { ...r, sets: rows } : r)),
  };
}

function setRpe(s: WorkoutState, e: Extract<WorkoutEvent, { type: 'SET_RPE' }>): WorkoutState {
  if (e.rpe === null) return { ...s, rpe: null };
  if (!isInt(e.rpe) || e.rpe < 1 || e.rpe > 10)
    throw new InvalidArgument('RPE must be an integer from 1 to 10.');
  return { ...s, rpe: e.rpe };
}

function abandon(s: WorkoutState, e: { now: number }): WorkoutState {
  return {
    ...s,
    status: 'abandoned',
    finishedAt: e.now,
    pausedAt: null,
    pausedFrom: null,
    ...clearedRest(),
    ...clearedStage(),
  };
}
