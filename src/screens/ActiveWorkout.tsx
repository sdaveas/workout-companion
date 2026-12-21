import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { navigate } from '../hooks/useHashRoute';
import { useAutoAdvance } from '../hooks/useAutoAdvance';
import { useNow } from '../hooks/useNow';
import { useWakeLock, type WakeState } from '../hooks/useWakeLock';
import { canKeepAwake, useKeepAwake } from '../hooks/useKeepAwake';
import { useCues } from '../hooks/useCues';
import { canVibrate, cue } from '../lib/cues';
import { useSession } from '../store/sessionStore';
import {
  getCurrentExercise,
  getCurrentRecord,
  getNextExercise,
  getWorkoutProgress,
} from '../engine/selectors';
import { autoRemainingMs, skipAction } from '../engine/auto';
import { remainingMs } from '../engine/rest';
import { elapsedMs, estimatedRemainingMs } from '../engine/time';
import { formatClock, formatDuration, formatSet, formatSetNumber, formatWeight } from '../lib/format';
import { figureSlug } from '../data/exerciseFigures';
import { GearIcon, PauseIcon, PlayIcon } from '../components/ui/icons';
import type { ProgramExercise, SetRecord, WorkoutAction, WorkoutState } from '../engine/types';
import { ExerciseDetails } from '../components/exercise/ExerciseDetails';
import { ExerciseImage } from '../components/exercise/ExerciseImage';
import { ExerciseMotion } from '../components/exercise/ExerciseMotion';
import { SetEntry } from '../components/workout/SetEntry';
import { ExerciseResultEdit } from '../components/workout/ExerciseResultEdit';
import { ProgressBar } from '../components/workout/ProgressBar';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { ScreenHeader } from '../components/ui/ScreenHeader';

const RUNNING: WorkoutState['status'][] = ['exercise_active', 'resting', 'exercise_complete'];

/** A double-tap on the preview's Start must not land on the set's primary button. */
const STAGE_GUARD_MS = 700;

/** How many upcoming exercises the break between exercises lists. */
const BREAK_LIST_MAX = 3;

/** How long the closing hand stays ticked before the rest screen takes over. */
const HAND_TICK_MS = 600;

const TRANSPORT_BTN =
  'flex h-12 flex-1 items-center justify-center rounded-xl border font-gym text-body disabled:opacity-40';

/** The primary action keeps the same size and type in every stage of the session. */
const PRIMARY_BTN = 'h-14 w-full font-gym text-row';

/** "6–10", or just "6" when the prescription is a single number. */
const repsText = (r: { min: number; max: number }) => (r.min === r.max ? `${r.min}` : `${r.min}–${r.max}`);

/**
 * The header carries one button; everything that is flipped once, plus the way out,
 * lives in this sheet.
 */
function SessionMenu({
  menuRef,
  perHand,
  canTogglePerHand,
  onPerHand,
  started,
  keepAwake,
  wake,
  onKeepAwake,
  onEnd,
  onRestart,
  sound,
  vibrate,
  onSound,
  onVibrate,
}: {
  menuRef: RefObject<HTMLDialogElement | null>;
  perHand: boolean;
  canTogglePerHand: boolean;
  onPerHand: () => void;
  /** Nothing to restart or end before the first set. */
  started: boolean;
  keepAwake: boolean;
  /** What the platform actually did with the lock. */
  wake: WakeState;
  onKeepAwake: () => void;
  onEnd: () => void;
  onRestart: () => void;
  sound: boolean;
  vibrate: boolean;
  onSound: () => void;
  onVibrate: () => void;
}) {
  return (
    <dialog
      ref={menuRef}
      aria-label="Session options"
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      className="mx-auto mb-[max(1rem,env(safe-area-inset-bottom))] mt-auto w-[calc(100%-2.5rem)] max-w-md rounded-2xl border border-line bg-surface p-0 text-white"
    >
      <div className="p-2">
        <MenuGroup label="Modes">
          {canKeepAwake() && (
            <MenuRow
              label="Keep screen on"
              on={keepAwake}
              // Say what the phone did: a refused lock is not a broken switch.
              note={keepAwake && wake === 'blocked' ? 'blocked' : undefined}
              onClick={onKeepAwake}
            />
          )}
          {canTogglePerHand && (
            <MenuRow label="Repeat for each hand" on={perHand} onClick={onPerHand} />
          )}
          {canVibrate() && <MenuRow label="Vibrate" on={vibrate} onClick={onVibrate} />}
          <MenuRow label="Sound" on={sound} onClick={onSound} />
        </MenuGroup>

        {/* Grey rather than gone: before the first set these exist, they just have
            nothing to act on yet. */}
        <MenuGroup label="Session">
          <button
            type="button"
            disabled={!started}
            onClick={onRestart}
            className="flex h-12 w-full items-center rounded-xl px-3 text-left text-body text-danger disabled:text-muted disabled:opacity-50"
          >
            Restart
          </button>
          <button
            type="button"
            disabled={!started}
            onClick={onEnd}
            className="flex h-12 w-full items-center rounded-xl px-3 text-left text-body text-danger disabled:text-muted disabled:opacity-50"
          >
            End session
          </button>
        </MenuGroup>
      </div>
    </dialog>
  );
}

/** A group of rows with one small heading, the way the Settings screen does it. */
function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-1 first:mt-0">
      <p className="px-3 pb-1 pt-2 text-label uppercase tracking-label text-muted">{label}</p>
      {children}
    </div>
  );
}

/** One switch: the label says what it does, the right hand says whether it is on. */
function MenuRow({
  label,
  on,
  onClick,
  sub = false,
  note,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  /** Indented under the switch it belongs to. */
  sub?: boolean;
  /** Replaces the on/off word when the platform said no. */
  note?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-12 w-full items-center justify-between rounded-xl pr-3 text-left text-body ${
        sub ? 'pl-7 text-muted' : 'pl-3'
      }`}
    >
      <span>{label}</span>
      <span
        className={`font-gym text-label ${
          note ? 'text-danger' : on ? 'text-accent' : 'text-muted'
        }`}
      >
        {note ?? (on ? 'on' : 'off')}
      </span>
    </button>
  );
}

/** One row per remaining exercise; the one about to start is lit up. */
/**
 * The set just logged, on its own screen: reps and weight. Cancel throws the draft
 * away, Save writes it once, so a slip of a thumb cannot rewrite a set.
 */
function ResultEdit({
  exercise,
  lastSet,
  total,
  onSave,
  onClose,
}: {
  exercise: ProgramExercise;
  lastSet: SetRecord;
  total: number;
  onSave: (value: { reps: number; weightKg: number | null }) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState({
    reps: lastSet.actualReps ?? exercise.reps.min,
    weightKg: lastSet.actualWeightKg ?? exercise.weightKg ?? null,
  });

  return (
    <div className="absolute inset-0 z-40 flex flex-col overflow-y-auto bg-ink px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="flex items-center justify-between">
        <p className="text-label uppercase tracking-label text-muted">Correct the set</p>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-line text-screen text-muted"
        >
          ×
        </button>
      </div>
      <h2 className="mt-1 truncate text-screen font-semibold">{exercise.name}</h2>
      <p className="mt-0.5 text-body text-muted">
        {`Set ${formatSet(lastSet.side, lastSet.setNumber, total)} · what you actually did`}
      </p>

      <div className="mt-4 rounded-2xl border border-line bg-surface px-4 py-2">
        <SetEntry exercise={exercise} draft={draft} onChange={setDraft} />
      </div>

      <p className="mt-3 text-body text-muted">
        The program itself does not change; this is what goes in the log.
      </p>

      <div className="mt-auto flex gap-2 pt-6">
        <Button className="h-12 flex-1" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" className="h-12 flex-[2]" onClick={() => onSave(draft)}>
          Save
        </Button>
      </div>
    </div>
  );
}

function ExerciseOverview({
  exercises,
  firstNumber,
  activeId,
  className,
}: {
  exercises: ProgramExercise[];
  firstNumber: number;
  activeId?: string | null;
  className?: string;
}) {
  return (
    <div data-testid="overview" className={className}>
      <p className="text-label uppercase tracking-label text-muted">Up next</p>
      <ul className="mt-1 divide-y divide-line">
        {exercises.map((next, i) => {
          const active = next.id === activeId;
          return (
            <li key={next.id} className="flex items-center gap-3 py-1.5">
              <span
                className={`w-5 shrink-0 text-right text-label tabular-nums ${
                  active ? 'text-accent' : 'text-muted'
                }`}
              >
                {firstNumber + i}
              </span>
              <span
                className={`min-w-0 flex-1 truncate text-row ${
                  active ? 'font-semibold text-white' : 'font-medium'
                }`}
              >
                {next.name}
              </span>
              <span className="shrink-0 text-body text-muted">
                {next.sets} × {repsText(next.reps)} · {formatWeight(next.weightKg, next.perHand)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * "SETS" plus one pip per set, in the progress bar's colours: done is accent, the current
 * set is white, a skipped one is dimmed. The word is what makes the pips read as sets on
 * a first visit; the pips carry the count. A one-hand movement gets one pip per pair of
 * hands. Screen readers get the count in words.
 */
function SetPips({ sets, current, perHand }: { sets: SetRecord[]; current: number; perHand: boolean }) {
  const step = perHand ? 2 : 1;
  const pips: string[] = [];
  for (let i = 0; i < sets.length; i += step) {
    const pair = sets.slice(i, i + step);
    pips.push(
      pair.every((x) => x.completed)
        ? 'bg-accent'
        : pair.every((x) => x.completed || x.skipped)
          ? 'bg-muted/40'
          : current >= i && current < i + step
            ? 'bg-white'
            : 'bg-line',
    );
  }
  const position = formatSetNumber(perHand, current + 1, sets.length);
  return (
    <div role="img" aria-label={`Set ${position}`} className="flex shrink-0 items-center gap-2">
      <span className="text-label uppercase tracking-label text-muted">Sets</span>
      <span className="flex gap-1">
        {pips.map((color, i) => (
          <span key={i} className={`h-1.5 w-4 rounded-full ${color}`} />
        ))}
      </span>
    </div>
  );
}

/** The set's target as a headline: poster digits, a lime dash, a quiet unit. */
function RepsTarget({ reps }: { reps: { min: number; max: number } }) {
  return (
    <>
      {reps.min}
      {reps.min !== reps.max && (
        <>
          <span className="text-accent">–</span>
          {reps.max}
        </>
      )}
      <span className="ml-2 text-screen text-muted">reps</span>
    </>
  );
}

/** The session transport: previous set, then skip the set or restart the break, then one more set. */
function TransportRow({
  state,
  dispatch,
}: {
  state: WorkoutState;
  dispatch: (action: WorkoutAction) => void;
}) {
  return (
    <div className="flex gap-2">
      <button
        type="button"
        aria-label="Previous set"
        disabled={state.undoStack.length === 0}
        onClick={() => dispatch({ type: 'UNDO' })}
        className={`${TRANSPORT_BTN} border-line text-muted`}
      >
        previous
      </button>
      {state.status === 'exercise_active' ? (
        <button
          type="button"
          aria-label="Skip set"
          onClick={() => {
            const action = skipAction(state);
            if (action) dispatch(action);
          }}
          className={`${TRANSPORT_BTN} border-line text-muted`}
        >
          skip
        </button>
      ) : state.restStartedAt != null ? (
        <button
          type="button"
          aria-label="Reset rest timer"
          onClick={() => dispatch({ type: 'RESTART_REST' })}
          className={`${TRANSPORT_BTN} border-line text-muted`}
        >
          reset timer
        </button>
      ) : (
        // No break to restart (the last set): hold the slot so previous stays put.
        <div aria-hidden className="flex-1" />
      )}
      <button
        type="button"
        aria-label="Repeat set"
        onClick={() => dispatch({ type: 'REPEAT_SET' })}
        className={`${TRANSPORT_BTN} border-line text-muted`}
      >
        repeat
      </button>
    </div>
  );
}

export function ActiveWorkout() {
  const state = useSession((s) => s.state);
  const error = useSession((s) => s.error);
  const clearError = useSession((s) => s.clearError);
  const dispatch = useSession((s) => s.dispatch);
  const reset = useSession((s) => s.reset);
  const restart = useSession((s) => s.restart);
  const startWorkout = useSession((s) => s.startWorkout);
  const endDialog = useRef<HTMLDialogElement>(null);
  const menuDialog = useRef<HTMLDialogElement>(null);
  const howToDialog = useRef<HTMLDialogElement>(null);
  const howToTrigger = useRef<HTMLButtonElement>(null);
  // The right hand ends a two-hand set: hold the screen briefly so the tick is seen.
  const [flashDone, setFlashDone] = useState(false);
  // A second tap during the hold must not queue a second completion.
  const holdRef = useRef(false);
  /** What the break is correcting: the set just done, or the exercise just done. */
  const [editing, setEditing] = useState<'set' | 'exercise' | null>(null);
  const [keepAwake, toggleKeepAwake] = useKeepAwake();
  const { sound, vibrate, toggleSound, toggleVibrate } = useCues();

  const status = state?.status;
  const autoMode = state?.mode === 'auto';
  // Auto is always on; the preview shows the mode the session will start in.
  const auto = status === 'ready' ? true : autoMode;
  const pausedInRest =
    status === 'paused' &&
    (state?.pausedFrom === 'resting' || state?.pausedFrom === 'exercise_complete');

  const now = useNow(1000, !!state);
  // Sets, breaks and auto mode all need a finer tick; a plain manual set does not.
  const tickNow = useNow(
    250,
    !!state &&
      (status === 'resting' || status === 'exercise_complete' || pausedInRest || autoMode),
  );
  useAutoAdvance(state, tickNow);

  useEffect(() => {
    if (!state) navigate('#/');
  }, [state]);

  useEffect(() => {
    if (status === 'completed') navigate(`#/summary/${state?.sessionId}`);
    if (status === 'abandoned') navigate('#/');
  }, [status, state?.sessionId]);

  const wake = useWakeLock(
    keepAwake && !!state && (RUNNING.includes(state.status) || state.status === 'paused'),
  );

  // One cue when a set lands, and a countdown on whichever clock is running. Keyed by
  // the clock instance so a restored session does not fire the marks it already passed.
  const doneAlert = useRef<number | null>(null);
  const countdown = useRef<{ key: string; marks: Set<number> }>({ key: '', marks: new Set() });

  useEffect(() => {
    if (!state) return;
    const done = getWorkoutProgress(state).done;
    if (doneAlert.current == null) {
      doneAlert.current = done;
    } else if (done !== doneAlert.current) {
      doneAlert.current = done;
      cue('set');
    }
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const clock = (() => {
      if (state.status === 'resting' || state.status === 'exercise_complete') {
        return { key: `rest:${state.restCount}`, left: remainingMs(state, tickNow) };
      }
      if (state.mode === 'auto' && state.status === 'exercise_active' && state.stageStartedAt != null) {
        return { key: `stage:${state.stageStartedAt}`, left: autoRemainingMs(state, tickNow) };
      }
      return null;
    })();
    if (!clock) return;
    if (countdown.current.key !== clock.key) {
      countdown.current = { key: clock.key, marks: new Set() };
    }
    const marks = countdown.current.marks;
    const fire = (at: number, kind: 'ten' | 'tick' | 'end') => {
      if (marks.has(at)) return;
      marks.add(at);
      cue(kind);
    };

    if (clock.left <= 0) {
      fire(0, 'end');
      return;
    }
    // Ceil, so "3" means the last whole second before 2, not the moment 3.0 starts.
    const secs = Math.ceil(clock.left / 1000);
    if (secs === 10) fire(10, 'ten');
    else if (secs <= 3) fire(secs, 'tick');
  }, [state, tickNow]);

  if (!state) return null;

  const exercise = getCurrentExercise(state);
  const record = getCurrentRecord(state);
  const nextExercise = getNextExercise(state);
  const progress = getWorkoutProgress(state);
  /** The drawing belongs to a set. On a break it only competes with the clock. */
  const inSet = state.status === 'exercise_active' || (state.status === 'paused' && !pausedInRest);
  const isReady = state.status === 'ready';
  /** The preview has no stepper, so its figure can take the stage a live set caps. */
  const artClass = isReady ? 'h-full w-full' : 'h-full max-h-72 w-full';
  /** A break shows the rest cue instead of the lift's own drawing. */
  const currentSet = record?.sets[state.currentSetIndex];
  const side = currentSet?.side ?? null;
  // Both clocks read the same tick, so the elapsed timer and the stage timer tick
  // together instead of drifting apart.
  const restLeft = remainingMs(state, now);
  const setLeft = autoRemainingMs(state, now);
  // The set count lives in the pips beside the exercise name.
  const metaLine = `Exercise ${state.currentExerciseIndex + 1} of ${state.program.exercises.length}`;
  const breakSource = state.status === 'paused' ? state.pausedFrom : state.status;
  const inStandingRest = breakSource === 'resting';
  /** The set just finished: the break is when its numbers get corrected, not the next. */
  const lastSet =
    breakSource === 'resting' && state.currentSetIndex > 0
      ? (record?.sets[state.currentSetIndex - 1] ?? null)
      : null;
  const lastLeft =
    lastSet?.side === 'right' && record && state.currentSetIndex >= 2
      ? (record.sets[state.currentSetIndex - 2] ?? null)
      : null;
  /** What a finished exercise recorded, for the break's sets/reps stepper. */
  const doneSets =
    record?.completedAt != null && exercise ? record.sets.length / (exercise.perHand ? 2 : 1) : 0;
  const completedRows = state.exerciseRecords.flatMap((r) => r.sets).filter((set) => set.completed);
  const totalReps = completedRows.reduce((n, set) => n + (set.actualReps ?? 0), 0);
  const totalVolume = completedRows.reduce(
    (n, set) => n + (set.actualWeightKg ?? 0) * (set.actualReps ?? 0),
    0,
  );
  const resultLine = (set: SetRecord, left: SetRecord | null) => {
    const unit = set.actualWeightKg != null ? ` · ${formatWeight(set.actualWeightKg, set.side != null)}` : '';
    if (set.side === 'right' && left) {
      return `L ${left.actualReps ?? 0} · R ${set.actualReps ?? 0} reps${unit}`;
    }
    return `${set.actualReps ?? 0} reps${unit}`;
  };
  const exerciseDone = exercise && record ? record.sets.filter((set) => set.completed) : [];
  const exerciseReps = exerciseDone.reduce((n, set) => n + (set.actualReps ?? 0), 0);
  const exerciseVolume = exerciseDone.reduce(
    (n, set) => n + (set.actualWeightKg ?? 0) * (set.actualReps ?? 0),
    0,
  );
  const canTogglePerHand =
    !!exercise &&
    !!record &&
    record.completedAt == null &&
    (status === 'ready' ||
      status === 'exercise_active' ||
      status === 'resting' ||
      (status === 'paused' && state.pausedFrom !== 'exercise_complete'));
  const inExerciseBreak = breakSource === 'exercise_complete';
  const restIsTimed = state.restStartedAt != null && restLeft > 0;
  const stageElapsed =
    state.stageStartedAt != null ? tickNow - state.stageStartedAt : Number.POSITIVE_INFINITY;
  const justStarted = state.startedAt != null && now - state.startedAt < STAGE_GUARD_MS;
  const primaryDisabled = auto ? stageElapsed < STAGE_GUARD_MS : justStarted;

  const handRows =
    side && record
      ? record.sets.slice(
          state.currentSetIndex - (state.currentSetIndex % 2),
          state.currentSetIndex - (state.currentSetIndex % 2) + 2,
        )
      : null;

  const laterCount = Math.max(
    0,
    state.program.exercises.length - (state.currentExerciseIndex + 1) - BREAK_LIST_MAX,
  );

  const slug = exercise ? figureSlug(exercise.name) : null;
  const nextSlug = nextExercise ? figureSlug(nextExercise.name) : null;
  const hasDetails =
    !!exercise &&
    (exercise.instructions.length > 0 ||
      exercise.commonMistakes.length > 0 ||
      exercise.equipment.length > 0 ||
      exercise.muscleGroups.length > 0);
  /** The (i) opens the form sheet, which now carries the animation too. */
  const canExplain = hasDetails || !!slug || !!exercise?.imageUrl;

  const kicker = (() => {
    if (state.status === 'exercise_active')
      return `${auto ? 'Auto' : 'Work'}${side ? ` · ${side} hand` : ''}`;
    if (state.status === 'resting') return restLeft > 0 ? 'Rest remaining' : 'Rest complete';
    if (state.status === 'exercise_complete')
      return nextExercise && state.restStartedAt != null
        ? 'Rest before the next exercise'
        : 'Exercise complete';
    if (state.status === 'paused')
      return pausedInRest ? 'Paused · break' : 'Paused · set';
    return 'Ready';
  })();

  const bigSlot = (() => {
    if (state.status === 'exercise_active') {
      if (auto) return formatClock(setLeft);
      if (!exercise) return null;
      return repsText(exercise.reps);
    }
    if (state.status === 'resting') return restLeft > 0 ? formatClock(restLeft) : 'Start when ready';
    if (state.status === 'exercise_complete') {
      if (nextExercise && state.restStartedAt != null)
        return restLeft > 0 ? formatClock(restLeft) : 'Continue when ready';
      return 'Continue when ready';
    }
    if (state.status === 'paused') {
      // A break with nothing frozen behind it (the last exercise) has no clock to show.
      if (pausedInRest)
        return state.restPausedMs != null ? formatClock(restLeft) : 'Continue when ready';
      if (auto) return formatClock(state.stagePausedMs ?? 0);
      if (!exercise) return null;
      return repsText(exercise.reps);
    }
    return null;
  })();

  /**
   * U12: the big number is a clock. `role="status"` sat on it, so a screen reader
   * re-read the countdown every second — a wall of numbers over the one thing the
   * user needs to hear. This region is silent unless the stage, the exercise or the
   * set changes, and it is derived from state rather than `now`, so ticking cannot
   * retrigger it.
   */
  const announcement = (() => {
    const name = exercise?.name ?? '';
    // Spoken, not read: "1 of 3", where the screen writes "1 / 3".
    const thisSet = exercise
      ? formatSet(side, state.currentSetIndex + 1, record?.sets.length ?? 0)
          .replace(' / ', ' of ')
          .replace(' · ', ', ')
      : '';
    if (isReady) return `Ready. ${state.program.name}. Start when you are ready.`;
    if (state.status === 'exercise_active' && exercise)
      return `Set ${thisSet}. ${name}, ${repsText(exercise.reps)} reps.`;
    if (state.status === 'resting')
      return restLeft > 0
        ? `Rest.${exercise ? ` Next: set ${thisSet}, ${name}.` : ''}`
        : 'Rest complete.';
    if (state.status === 'exercise_complete')
      return nextExercise && state.restStartedAt != null
        ? restLeft > 0
          ? `Exercise complete. Rest, then ${nextExercise.name}.`
          : `Exercise complete. Continue when ready for ${nextExercise.name}.`
        : 'Exercise complete. Continue when ready.';
    if (state.status === 'paused') return pausedInRest ? 'Paused. Break.' : 'Paused. Set.';
    return '';
  })();

  // Six XL digits cost 60 px of stage height; on a phone the drawing needs those.
  const bigNumber = 'text-5xl [@media(min-height:760px)]:text-6xl';
  const bigClass =
    state.status === 'resting' || pausedInRest
      ? bigNumber
      : state.status === 'exercise_complete'
        ? 'text-screen'
        : bigNumber;

  return (
    <main
      // Marks the screen so the drawing's flip animation freezes with the clocks.
      data-paused={state.status === 'paused' ? '' : undefined}
      className="relative mx-auto flex h-dvh w-full max-w-md flex-col overflow-hidden"
    >
      <ScreenHeader
        className="px-5 pt-[max(1rem,env(safe-area-inset-top))]"
        back={{
          to: '#/',
          label: 'Home',
          compact: true,
          onSelect: isReady
            ? () => {
                reset();
                navigate('#/');
              }
            : undefined,
        }}
        title={
          <div>
            <p className="truncate text-label uppercase tracking-label text-muted">
              {state.program.name}
            </p>
            {!isReady && <p className="truncate text-body tabular-nums text-muted">{metaLine}</p>}
          </div>
        }
        actions={
          <>
            {/* One tap stops every clock: the workout, and the set clock when auto runs.
                The engine's pause already freezes both. */}
            {(state.status === 'paused' ||
              state.status === 'exercise_active' ||
              state.status === 'resting' ||
              state.status === 'exercise_complete') && (
              <button
                type="button"
                aria-label={state.status === 'paused' ? 'Resume' : 'Pause'}
                onClick={() => dispatch({ type: state.status === 'paused' ? 'RESUME' : 'PAUSE' })}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                  state.status === 'paused' ? 'border-line text-accent' : 'border-line text-muted'
                }`}
              >
                {state.status === 'paused' ? <PlayIcon /> : <PauseIcon />}
              </button>
            )}
            <button
              type="button"
              aria-label="Settings"
              aria-haspopup="dialog"
              onClick={() => menuDialog.current?.showModal()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line text-muted"
            >
              <GearIcon />
            </button>
          </>
        }
      >
        {!isReady && (
          <>
            {/* One tick drives both clocks, so they change together. */}
            <div className="mt-1 flex min-h-11 items-center gap-2">
              <p className="text-screen font-semibold tabular-nums" aria-label="elapsed time">
                {formatClock(elapsedMs(state, now))}
              </p>
              <p className="text-body text-muted">{`${formatDuration(estimatedRemainingMs(state, now))} left`}</p>
            </div>
            <div className="mt-1">
              <ProgressBar
                value={progress.ratio}
                parts={state.exerciseRecords.map((r) => ({
                  value: r.sets.length === 0 ? 0 : r.sets.filter((set) => set.completed).length / r.sets.length,
                  weight: r.sets.length,
                  ticks:
                    r.sets.length > 1
                      ? Array.from({ length: r.sets.length - 1 }, (_, i) => (i + 1) / r.sets.length)
                      : [],
                }))}
                label={`${progress.done} of ${progress.total} sets${
                  progress.skipped > 0 ? `, ${progress.skipped} skipped` : ''
                }`}
              />
            </div>
          </>
        )}
      </ScreenHeader>

      {error && (
        <div className="absolute inset-x-5 bottom-44 z-30">
          <Banner message={error} onDismiss={clearError} />
        </div>
      )}

      <section
        data-testid="stage"
        // U9: at 200% text the stage is taller than the phone. Scrolling it keeps every
        // row reachable; `overflow-hidden` used to clip the bottom ones with no way down.
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-5 pb-2 pt-3"
      >
        <p className="sr-only" aria-live="polite" aria-atomic="true" data-testid="stage-live">
          {announcement}
        </p>
        <div className="flex shrink-0 items-center justify-between gap-2">
          <p className="text-label uppercase tracking-label text-muted">{kicker}</p>
          {(inSet || isReady) && exercise && exercise.sets > 1 && record && (
            <SetPips sets={record.sets} current={state.currentSetIndex} perHand={exercise.perHand} />
          )}
        </div>

        {/* The −15s/+15s pair hugs the clock it moves, so a short screen keeps its rows. */}
        <div className="mt-1 flex shrink-0 items-center gap-2">
          {bigSlot && (
            <p data-testid="stage-big" className={`font-gym tabular-nums ${bigClass}`}>
              {exercise && bigSlot === repsText(exercise.reps) ? <RepsTarget reps={exercise.reps} /> : bigSlot}
            </p>
          )}
          {state.status === 'exercise_active' && auto && (
            <>
              <Button
                className="ml-auto h-10 px-2.5 font-gym"
                onClick={() => dispatch({ type: 'EXTEND_STAGE', seconds: -15 })}
              >
                −15s
              </Button>
              <Button
                className="h-10 px-2.5 font-gym"
                onClick={() => dispatch({ type: 'EXTEND_STAGE', seconds: 15 })}
              >
                +15s
              </Button>
            </>
          )}
          {(state.status === 'resting' ||
            (state.status === 'exercise_complete' && state.restStartedAt != null)) &&
            restLeft > 0 && (
              <>
                <Button
                  className="ml-auto h-10 px-2.5 font-gym"
                  onClick={() => dispatch({ type: 'ADJUST_REST', seconds: -15 })}
                >
                  −15s
                </Button>
                <Button
                  className="h-10 px-2.5 font-gym"
                  onClick={() => dispatch({ type: 'ADJUST_REST', seconds: 15 })}
                >
                  +15s
                </Button>
              </>
            )}
        </div>

        {(inSet || isReady) && exercise && (
          <div className="mt-2 flex shrink-0 items-center gap-2">
            <h1
              className="min-w-0 flex-1 truncate text-screen font-semibold leading-tight"
              title={exercise.name}
            >
              {exercise.name}
            </h1>
            {canExplain && (
              <button
                type="button"
                ref={howToTrigger}
                aria-label="How to do it"
                onClick={() => howToDialog.current?.showModal()}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line font-serif text-screen italic text-muted"
              >
                i
              </button>
            )}
          </div>
        )}
        {/* A manual set already says this: the reps are the big number, the weight is in
            the stepper. Auto (a clock up there) and the preview still need the line. */}
        {(inSet || isReady) && exercise && bigSlot !== repsText(exercise.reps) && (
          <p className="shrink-0 truncate text-body text-muted">
            {repsText(exercise.reps)} · {formatWeight(exercise.weightKg, exercise.perHand)}
          </p>
        )}

        {handRows && state.status === 'exercise_active' && (
          <div className="mt-2 grid shrink-0 grid-cols-2 gap-2">
            {handRows.map((hand) => (
              <div
                key={hand.setNumber}
                className={`flex items-center justify-between rounded-xl border px-3 py-1.5 text-body ${
                  hand.completed || (flashDone && hand.side === side)
                    ? 'border-accent text-accent'
                    : 'border-line text-muted'
                }`}
              >
                <span>{hand.side === 'left' ? 'Left hand' : 'Right hand'}</span>
                <span>{hand.completed || (flashDone && hand.side === side) ? '✓' : '·'}</span>
              </div>
            ))}
          </div>
        )}

        {exercise && (inSet || isReady) && (
          <div className="mt-2 flex min-h-0 flex-1 items-center justify-center">
            {slug ? (
              <ExerciseMotion slug={slug} className={artClass} />
            ) : (
              <ExerciseImage src={exercise.imageUrl} alt={exercise.name} className={artClass} />
            )}
          </div>
        )}

        {/* The preview is otherwise a title and a list with a void under it. */}
        {isReady && state.program.exercises.length > 1 && (
          <ExerciseOverview
            className="mt-3 flex flex-col"
            exercises={state.program.exercises.slice(1)}
            firstNumber={2}
          />
        )}

        {exercise && state.draft && state.status === 'exercise_active' && (
          <div data-testid="stepper" className="mt-2 shrink-0 rounded-2xl border border-line bg-surface px-3 py-1">
            <SetEntry
              compact
              exercise={exercise}
              draft={state.draft}
              onChange={(draft) => dispatch({ type: 'SET_DRAFT', ...draft })}
            />
          </div>
        )}

        {inStandingRest && lastSet?.completed && record && (
          <div
            data-testid="rest-summary"
            className="mt-2 shrink-0 rounded-xl border border-line bg-surface px-3 py-2"
          >
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-label uppercase tracking-label text-muted">Set done</p>
              <p className="shrink-0 text-body tabular-nums text-muted">
                {`${progress.done} of ${progress.total} sets`}
              </p>
            </div>
            <p className="mt-0.5 truncate text-row font-semibold tabular-nums">
              {resultLine(lastSet, lastLeft)}
            </p>
            <p className="truncate text-body text-muted">
              {`${formatSet(lastSet.side, lastSet.setNumber, record.sets.length)} · ${exercise?.name ?? ''}`}
            </p>
            <p className="truncate text-body tabular-nums text-muted">
              {`This session · ${totalReps} reps${
                totalVolume > 0 ? ` · ${Math.round(totalVolume * 10) / 10} kg` : ''
              }`}
            </p>
          </div>
        )}

        {/* A break is when the set just logged gets corrected — it was 12, not 10. The
            numbers live on their own screen: the clock needs the room, and a mis-tap
            here should not rewrite history. */}
        {exercise && lastSet?.completed && record && state.status === 'resting' && (
          <Button
            data-testid="edit-result"
            className="mt-2 h-11 shrink-0"
            onClick={() => setEditing('set')}
          >
            {`Edit set ${formatSet(lastSet.side, lastSet.setNumber, record.sets.length)}`}
          </Button>
        )}

        {inStandingRest && (
          <div
            data-testid="rest-cue"
            className="mt-2 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center"
          >
            {restIsTimed && (
              <p className="text-screen font-semibold uppercase tracking-label text-muted">Rest</p>
            )}
            {exercise && (
              <div className="min-w-0 space-y-1">
                <p className="text-row font-semibold">
                  {`Next · set ${formatSet(side, state.currentSetIndex + 1, record?.sets.length ?? 0)}`}
                </p>
                <p className="truncate text-body text-muted">
                  {exercise.name} · {repsText(exercise.reps)} reps
                </p>
              </div>
            )}
          </div>
        )}

        {/* Decide the next set's reps and weight while the break runs: the draft is
            already what the next set starts from. */}
        {exercise && state.draft && state.status === 'resting' && (
          <div
            data-testid="stepper"
            className="mt-2 shrink-0 rounded-2xl border border-line bg-surface px-3 py-1"
          >
            <SetEntry
              compact
              exercise={exercise}
              draft={state.draft}
              onChange={(draft) => dispatch({ type: 'SET_DRAFT', ...draft })}
            />
          </div>
        )}

        {inExerciseBreak && exercise && record && doneSets > 0 && (
          <div
            data-testid="rest-summary"
            className="mt-2 shrink-0 rounded-xl border border-line bg-surface px-3 py-2"
          >
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-label uppercase tracking-label text-muted">Exercise done</p>
              <p className="shrink-0 text-body tabular-nums text-muted">
                {`${Math.round(doneSets)} ${Math.round(doneSets) === 1 ? 'set' : 'sets'}`}
              </p>
            </div>
            <p className="mt-0.5 truncate text-row font-semibold tabular-nums">
              {`${exerciseReps} reps${
                exerciseVolume > 0 ? ` · ${Math.round(exerciseVolume * 10) / 10} kg` : ''
              }`}
            </p>
            <p className="truncate text-body text-muted">{exercise.name}</p>
          </div>
        )}

        {/* The exercise break previews the next lift: the plan with the next exercise lit
            up, then its drawing under that label. The drawing takes whatever height the
            list leaves, so a short list does not leave a void and a long one still fits;
            `min-h-[24%]` is its floor in the column, so it cannot be squeezed to a smudge
            (18 % of the stage — the drawing is the instruction here, the words are not).
            The `REST` word below is the first thing to go when the stage is short: the
            countdown above it already says the same thing in bigger type. 949 px of
            viewport is 700 px of stage (header + footer = 249 px on every phone). */}
        {inExerciseBreak && nextExercise && (
          <div data-testid="rest-cue" className="mt-2 flex min-h-0 flex-1 flex-col">
            {restIsTimed && (
              <p className="hidden text-screen font-semibold uppercase tracking-label text-muted [@media(min-height:949px)]:block">
                Rest
              </p>
            )}
            {/* Same for the exercise just finished: correct it on its own screen. */}
            {exercise && doneSets > 0 && (
              <Button
                data-testid="edit-result"
                className="mt-2 h-11 shrink-0"
                onClick={() => setEditing('exercise')}
              >
                {`Edit ${exercise.name} · ${doneSets} ${doneSets === 1 ? 'set' : 'sets'}`}
              </Button>
            )}

            {/* The next three are enough to plan the break; the rest would squeeze the
                drawing to a smudge on a small phone. The ready screen has the full plan. */}
            <ExerciseOverview
              className="mt-2 shrink-0"
              exercises={state.program.exercises.slice(
                state.currentExerciseIndex + 1,
                state.currentExerciseIndex + 1 + BREAK_LIST_MAX,
              )}
              firstNumber={state.currentExerciseIndex + 2}
              activeId={nextExercise.id}
            />
            {laterCount > 0 && (
              <p className="shrink-0 pt-1 text-body text-muted [@media(max-height:948px)]:hidden">
                +{laterCount} more
              </p>
            )}
            <div className="mt-2 flex min-h-[24%] flex-1 items-center justify-center">
              {nextSlug ? (
                <ExerciseMotion slug={nextSlug} className="h-full max-h-56 w-full" />
              ) : (
                <ExerciseImage
                  src={nextExercise.imageUrl}
                  alt={nextExercise.name}
                  className="h-full max-h-56 w-full"
                />
              )}
            </div>
          </div>
        )}

        {inExerciseBreak && !nextExercise && (
          <div
            data-testid="rest-cue"
            className="mt-2 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center"
          >
            {restIsTimed && (
              <p className="text-screen font-semibold uppercase tracking-label text-muted">Rest</p>
            )}
            <p className="text-row font-semibold">Last exercise done</p>
          </div>
        )}
      </section>

      <footer
        data-testid="footer"
        className="shrink-0 border-t border-line bg-ink px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2"
      >
        {isReady && (
          <Button variant="primary" className={PRIMARY_BTN} onClick={startWorkout}>
            Start
          </Button>
        )}

        {state.status === 'exercise_active' && exercise && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <Button
                variant="primary"
                className={PRIMARY_BTN}
                disabled={primaryDisabled}
                onClick={() => {
                  const action = {
                    type: 'COMPLETE_SET',
                    reps: state.draft?.reps ?? exercise.reps.min,
                    weightKg: state.draft?.weightKg ?? exercise.weightKg ?? null,
                  } as const;
                  if (holdRef.current) return;
                  if (side !== 'right') return dispatch(action);
                  holdRef.current = true;
                  setFlashDone(true);
                  window.setTimeout(() => {
                    holdRef.current = false;
                    setFlashDone(false);
                    dispatch(action);
                  }, HAND_TICK_MS);
                }}
              >
                {auto ? 'Done now' : side ? `Complete ${side} hand` : 'Complete set'}
              </Button>
            </div>
            <TransportRow state={state} dispatch={dispatch} />
          </div>
        )}

        {state.status === 'resting' && (
          <div className="space-y-2">
            <div className="flex gap-2">
              {restLeft === 0 ? (
                <Button variant="primary" className={PRIMARY_BTN} onClick={() => dispatch({ type: 'REST_DONE' })}>
                  Start set
                </Button>
              ) : (
                <Button className={PRIMARY_BTN} onClick={() => dispatch({ type: 'SKIP_REST' })}>
                  Skip rest
                </Button>
              )}
            </div>
            <TransportRow state={state} dispatch={dispatch} />
          </div>
        )}

        {state.status === 'paused' && (
          <Button variant="primary" className="h-14 w-full font-gym text-row" onClick={() => dispatch({ type: 'RESUME' })}>
            Resume
          </Button>
        )}

        {state.status === 'exercise_complete' && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <Button variant="primary" className={PRIMARY_BTN} onClick={() => dispatch({ type: 'NEXT_EXERCISE' })}>
                {nextExercise ? 'Continue' : 'Finish workout'}
              </Button>
            </div>
            <TransportRow state={state} dispatch={dispatch} />
          </div>
        )}
      </footer>

      <SessionMenu
        menuRef={menuDialog}
        perHand={exercise?.perHand ?? false}
        canTogglePerHand={canTogglePerHand}
        onPerHand={() => {
          if (exercise) dispatch({ type: 'SET_PER_HAND', perHand: !exercise.perHand });
        }}
        started={!isReady}
        keepAwake={keepAwake}
        wake={wake}
        onKeepAwake={toggleKeepAwake}
        sound={sound}
        vibrate={vibrate}
        onSound={() => {
          // Turning it on plays one cue: if the phone stays silent, that is the phone,
          // not the switch. Forced, because the pref lands in localStorage on the next
          // render.
          if (!sound) cue('set', true);
          toggleSound();
        }}
        onVibrate={() => {
          if (!vibrate) cue('set', true);
          toggleVibrate();
        }}
        onEnd={() => {
          menuDialog.current?.close();
          endDialog.current?.showModal();
        }}
        onRestart={() => {
          menuDialog.current?.close();
          if (confirm('Restart this workout? Today’s progress is lost.')) {
            restart();
          }
        }}
      />

      {/* A native modal: it dims the screen, traps focus, and Esc or a tap outside closes it. */}
      <dialog
        ref={endDialog}
        aria-label="End this session?"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="mx-auto mb-[max(1rem,env(safe-area-inset-bottom))] mt-auto w-[calc(100%-2.5rem)] max-w-md rounded-2xl border border-line bg-surface p-0 text-white"
      >
        <div className="p-4">
          <p className="mb-3 text-body font-semibold">End this session?</p>
          <div className="flex gap-2">
            <Button className="flex-1 font-gym" onClick={() => dispatch({ type: 'FINISH' })}>
              Finish &amp; save
            </Button>
            <Button
              variant="danger"
              className="flex-1 font-gym"
              onClick={() => {
                if (confirm('Abandon this session? It will not appear in history.')) {
                  dispatch({ type: 'ABANDON' });
                }
              }}
            >
              Abandon
            </Button>
          </div>
          <Button variant="ghost" className="mt-2 w-full" onClick={() => endDialog.current?.close()}>
            Keep going
          </Button>
        </div>
      </dialog>

      {editing === 'set' && exercise && lastSet?.completed && (
        <ResultEdit
          exercise={exercise}
          lastSet={lastSet}
          total={record?.sets.length ?? 0}
          onClose={() => setEditing(null)}
          onSave={(value) => {
            dispatch({
              type: 'UPDATE_SET_RESULT',
              exerciseIndex: state.currentExerciseIndex,
              setNumber: lastSet.setNumber,
              reps: value.reps,
              weightKg: value.weightKg,
            });
            // The next set starts from the number just corrected.
            dispatch({ type: 'SET_DRAFT', reps: value.reps, weightKg: value.weightKg });
            setEditing(null);
          }}
        />
      )}

      {editing === 'exercise' && exercise && record && (
        <ExerciseResultEdit
          exercise={exercise}
          record={record}
          onClose={() => setEditing(null)}
          onSave={(value) => {
            dispatch({
              type: 'SET_EXERCISE_RESULT',
              exerciseIndex: state.currentExerciseIndex,
              sets: value.sets,
              reps: value.reps[0] ?? 0,
              repsBySet: value.reps,
            });
            setEditing(null);
          }}
        />
      )}

      {/* A native modal: full screen, but the set behind it cannot be reached by Tab
          or Enter, and Esc/close hand focus back to the i button. It fills the screen,
          so there is no backdrop to tap. */}
      {exercise && (
        <dialog
          ref={howToDialog}
          aria-label={exercise.name}
          onClose={() => howToTrigger.current?.focus()}
          className="m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-ink p-0 text-white"
        >
          <div className="flex h-full flex-col overflow-y-auto px-5 pb-6 pt-[max(1rem,env(safe-area-inset-top))]">
            <div className="flex items-center justify-between">
              <h2 className="text-screen font-semibold">{exercise.name}</h2>
              <Button className="h-11 font-gym" onClick={() => howToDialog.current?.close()}>
                Close
              </Button>
            </div>
            {slug ? (
              <div className="mt-4">
                <ExerciseMotion slug={slug} className="h-40 w-full" />
              </div>
            ) : exercise.imageUrl ? (
              <div className="mt-4">
                <ExerciseImage src={exercise.imageUrl} alt={exercise.name} className="h-40 w-full" />
              </div>
            ) : null}
            <ExerciseDetails exercise={exercise} open />
          </div>
        </dialog>
      )}
    </main>
  );
}
