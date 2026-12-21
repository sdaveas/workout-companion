import { ScreenHeader } from '../components/ui/ScreenHeader';
import { useEffect, useState } from 'react';
import type { Program, Weekday } from '../engine/types';
import { describeError } from '../schemas/program';
import { usePrograms } from '../store/programsStore';
import { conflictingProgram, renameProgram, suggestedName, uniqueId, uniqueName, withIdentity } from '../lib/identity';
import { decodePrograms, type Performed, type PerformedSet } from '../lib/share';
import { saveProgram } from '../storage/programs';
import { exerciseCount, formatDay, formatWeight } from '../lib/format';
import { withDays } from '../lib/schedule';
import { NameConflict } from '../components/programs/NameConflict';
import { ADD_PRIMARY, ADD_SECONDARY, CopyForApp, showCopyForApp } from '../components/ui/CopyForApp';
import { CoachChat } from '../components/ui/CoachChat';
import { Thumb } from '../components/exercise/Thumb';
import { coachBrief, WANT_SHARED } from '../lib/coachBrief';

const DAYS: Weekday[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

type Loaded =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; programs: Program[]; performed?: Performed };

/** One set the sender logged: reps, both hands when unilateral, weight if any. */
function loggedSet(set: PerformedSet): string {
  const reps = `${set.reps}${set.repsRight === undefined ? '' : `/${set.repsRight}`}`;
  return set.weightKg === null ? `${reps} reps` : `${reps} reps × ${set.weightKg} kg`;
}

/**
 * The days live in the program's own JSON, so a backup or a re-export carries them.
 * `raw` is what a backup writes, so patching only the object would lose the schedule.
 */
function DayPicker({ days, onChange }: { days: Weekday[]; onChange: (d: Weekday[]) => void }) {
  return (
    <div className="mt-4">
      <p className="text-label uppercase tracking-label text-muted">Train it</p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Train it">
        <button
          type="button"
          aria-pressed={days.length === 0}
          onClick={() => onChange([])}
          className={`min-h-11 rounded-full border px-3 text-label ${
            days.length === 0
              ? 'border-accent bg-accent font-semibold text-ink'
              : 'border-line text-muted'
          }`}
        >
          One-off
        </button>
        {DAYS.map((d) => {
          const on = days.includes(d);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? days.filter((x) => x !== d) : [...days, d])}
              className={`min-h-11 rounded-full border px-3 text-label ${
                on ? 'border-accent bg-accent font-semibold text-ink' : 'border-line text-muted'
              }`}
            >
              {formatDay(d).slice(0, 3)}
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-body text-muted">
        {days.length === 0
          ? 'One-off: it waits in your list until you start it.'
          : 'Home shows it every week on the days you picked.'}
      </p>
    </div>
  );
}

/** One exercise, with everything the plan says and the sender's numbers when there are any. */
function ExercisePreview({
  exercise,
  performed,
}: {
  exercise: Program['exercises'][number];
  performed?: (PerformedSet | null)[] | null;
}) {
  const reps =
    exercise.reps.min === exercise.reps.max
      ? `${exercise.reps.min}`
      : `${exercise.reps.min}–${exercise.reps.max}`;
  const weight =
    exercise.weightKg == null
      ? exercise.perHand
        ? 'Bodyweight · per side'
        : 'Bodyweight'
      : formatWeight(exercise.weightKg, exercise.perHand);
  const rest = exercise.restSeconds === 0 ? 'no rest' : `${exercise.restSeconds}s rest`;

  return (
    <li className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-start gap-3">
        <Thumb name={exercise.name} />
        <div className="min-w-0 flex-1">
          <p className="text-row font-medium">{exercise.name}</p>
          <p className="mt-0.5 text-body text-muted">
            {exercise.sets} {exercise.sets === 1 ? 'set' : 'sets'} × {reps} reps
          </p>
          <p className="text-body text-muted">
            {weight} · {rest}
            {exercise.nextRestSeconds !== exercise.restSeconds
              ? ` · ${exercise.nextRestSeconds}s before the next exercise`
              : ''}
          </p>
        </div>
      </div>
      {exercise.instructions.length > 0 && (
        <ul className="mt-2 space-y-1 pl-1 text-body text-muted">
          {exercise.instructions.map((line, n) => (
            <li key={n}>{line}</li>
          ))}
        </ul>
      )}
      {performed !== undefined && (
        <div className="mt-2 rounded-lg bg-ink px-3 py-2">
          <p className="text-label uppercase tracking-label text-muted">They did</p>
          {performed === null || performed.length === 0 ? (
            <p className="mt-0.5 text-body text-muted">Not done</p>
          ) : (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {performed.map((set, n) =>
                set === null ? (
                  <span
                    key={n}
                    className="rounded-md border border-line px-2 py-1 font-mono text-body text-muted"
                  >
                    {n + 1}: skipped
                  </span>
                ) : (
                  <span
                    key={n}
                    className="rounded-md border border-line px-2 py-1 font-mono text-body text-accent/90"
                  >
                    {n + 1}: {loggedSet(set)}
                  </span>
                ),
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** The whole plan, not a teaser: name, description, stats and every exercise. */
function ProgramPreview({
  program,
  performed,
  sharedWorkout = false,
}: {
  program: Program;
  performed?: Performed;
  sharedWorkout?: boolean;
}) {
  const sets = program.exercises.reduce((n, e) => n + e.sets, 0);
  const meta = [
    exerciseCount(program.exercises.length),
    `${sets} ${sets === 1 ? 'set' : 'sets'}`,
    program.estimatedDurationMinutes ? `~${program.estimatedDurationMinutes} min` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="mt-4 overflow-hidden rounded-2xl border border-accent/25 bg-surface">
      <div className="border-b border-line p-4">
        <p className="text-label uppercase tracking-label text-accent">
          {sharedWorkout ? 'Shared workout' : 'Shared with you'}
        </p>
        <h2 className="mt-1 text-screen font-semibold">{program.name}</h2>
        {program.description && (
          <p className="mt-1 text-body text-muted">{program.description}</p>
        )}
        <p className="mt-2 text-body text-muted">{meta}</p>
        {sharedWorkout && (
          <p className="mt-2 text-body text-muted">
            The numbers below are what they did. You get the plan, and your own numbers.
          </p>
        )}
      </div>
      <ul className="space-y-2 p-3">
        {program.exercises.map((exercise, i) => (
          <ExercisePreview
            key={exercise.id}
            exercise={exercise}
            performed={performed ? (performed[i] ?? null) : undefined}
          />
        ))}
      </ul>
    </section>
  );
}

/** A brief about a shared program, for the receiver to discuss before adding it. */
function sharedBrief(program: Program): string {
  return coachBrief({ program, sessions: [], want: WANT_SHARED });
}

/**
 * `#/share/<payload>` — a whole program or workout inside the link. Nothing is written
 * until the user says so, and the week is theirs to choose: links never carry a schedule.
 */
export function AddShared({ payload }: { payload: string }) {
  // On iOS outside the home-screen app this may be the wrong storage: ask first.
  const [here, setHere] = useState(false);
  const bridge = showCopyForApp() && !here;
  const programs = usePrograms((s) => s.programs);
  const loaded = usePrograms((s) => s.loaded);
  const load = usePrograms((s) => s.load);
  const [state, setState] = useState<Loaded>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<Weekday[]>([]);

  useEffect(() => {
    let alive = true;
    void decodePrograms(payload).then((result) => {
      if (!alive) return;
      setState(
        result.ok
          ? { kind: 'ready', programs: result.programs, performed: result.performed }
          : {
              kind: 'error',
              message: describeError(result.error)[0]?.message ?? 'That link is not readable.',
            },
      );
    });
    return () => {
      alive = false;
    };
  }, [payload]);

  async function add(program: Program, name?: string) {
    setBusy(true);
    setError(null);
    try {
      let target = program;
      if (name !== undefined) {
        const renamed = renameProgram(program, name, programs);
        if (!renamed.ok) {
          setError(renamed.error);
          return;
        }
        target = renamed.program;
      }
      await saveProgram(withDays(target, days));
      await load();
      // Its own page: what is in it, and Start pinned at the bottom.
      location.hash = `#/program/${target.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const shared = state.kind === 'ready' ? state.programs : [];
  const performed = state.kind === 'ready' ? state.performed : undefined;
  const single = shared.length === 1 ? shared[0] : null;
  const clash = single && loaded ? conflictingProgram(single, programs) : null;
  const firstProgram = loaded && programs.length === 0;

  /** Several at once: same names as the sender unless taken, then numbered. */
  async function addAll() {
    setBusy(true);
    setError(null);
    try {
      const names = programs.map((p) => p.name);
      const ids = programs.map((p) => p.id);
      for (const offer of shared) {
        const name = uniqueName(offer.name, names);
        const program = withIdentity(offer, name, uniqueId(name, ids));
        await saveProgram(program);
        names.push(name);
        ids.push(program.id);
      }
      await load();
      usePrograms.setState({ notice: `${shared.length} programs added.` });
      location.hash = '#/programs';
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-md px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <ScreenHeader
        back={{ to: '#/', label: 'Home', compact: true }}
        title={
          <h1 className="text-label font-semibold uppercase tracking-label">
            {shared.length > 1
              ? 'Shared programs'
              : performed
                ? 'Shared workout'
                : 'Shared program'}
          </h1>
        }
      />

      {state.kind === 'ready' && bridge && <CopyForApp onHere={() => setHere(true)} />}

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-body text-danger">
          {error}
        </p>
      )}

      {state.kind === 'loading' && <p className="mt-6 text-body text-muted">Reading the link…</p>}

      {state.kind === 'error' && (
        <section className="mt-6 rounded-xl border border-line bg-surface p-4">
          <p className="text-body font-semibold text-danger">This link is not a program</p>
          <p className="mt-1 text-body text-muted">{state.message}</p>
          <p className="mt-2 text-body text-muted">Ask again for the full link — messages sometimes cut it.</p>
        </section>
      )}

      {state.kind === 'ready' && !loaded && (
        <p className="mt-6 text-body text-muted">Checking your programs…</p>
      )}

      {shared.length > 1 && (
        <>
          <p className="mt-4 text-body text-muted">
            Someone shared {shared.length} programs with you. Here is everything in them.
          </p>
          <div className="space-y-4">
            {shared.map((p) => (
              <ProgramPreview key={p.id} program={p} />
            ))}
          </div>
          {loaded && (
            <section className="mt-5 rounded-xl border border-line bg-surface p-4">
              <p className="text-label uppercase tracking-label text-muted">Add them</p>
              <p className="mt-1 text-body text-muted">
                Set their days on Home once they are in.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void addAll()}
                className={bridge ? ADD_SECONDARY : ADD_PRIMARY}
              >
                {busy ? 'Adding…' : `Add all ${shared.length} to my programs`}
              </button>
              <a href="#/" className="mt-2 flex h-11 items-center justify-center text-body text-muted underline">
                Don’t add them
              </a>
              <p className="text-center text-body text-muted">Nothing is saved until you add them.</p>
            </section>
          )}
        </>
      )}

      {single && (
        <>
          <ProgramPreview
            program={single}
            performed={performed}
            sharedWorkout={performed !== undefined}
          />
          {loaded && !clash && (
            <>
              <section className="mt-5 rounded-xl border border-line bg-surface p-4">
                <DayPicker days={days} onChange={setDays} />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void add(single)}
                  className={bridge ? ADD_SECONDARY : ADD_PRIMARY}
                >
                  {busy ? 'Adding…' : 'Add to my programs'}
                </button>
                <p className="mt-2 text-center text-body text-muted">
                  Adds it as is — same exercises, sets, reps and weights. Nothing is saved until you add it.
                </p>
                <a href="#/" className="mt-1 flex h-11 items-center justify-center text-body text-muted underline">
                  Don’t add it
                </a>
              </section>
            </>
          )}
          <CoachChat
            brief={() => sharedBrief(single)}
            description={
              <>
                Opens ChatGPT with this program so you can ask how it works, what it trains, or
                how to make it yours.
              </>
            }
            openLabel="Discuss this program with ChatGPT"
            inApp={{ to: '#/coach', label: 'Ask the coach in the app' }}
          />
          {loaded && clash && (
            <>
              <section className="mt-5 rounded-xl border border-line bg-surface p-4">
                <p className="text-body">You already have a program with this name.</p>
              </section>
              <DayPicker days={days} onChange={setDays} />
              <NameConflict
                taken={clash.name}
                existingNames={programs.map((p) => p.name)}
                suggested={suggestedName(single, programs)}
                busy={busy}
                onSave={(name) => void add(single, name)}
              />
            </>
          )}
          {loaded && firstProgram && (
            <a
              href="#/programs/new"
              className="mt-4 flex min-h-14 items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3"
            >
              <span>
                <span className="block text-row font-medium">Create your own first program</span>
                <span className="block text-body text-muted">
                  Start from scratch, or let the coach interview you.
                </span>
              </span>
              <span aria-hidden className="text-muted">
                →
              </span>
            </a>
          )}
        </>
      )}

      {shared.length > 1 && loaded && firstProgram && (
        <a
          href="#/programs/new"
          className="mt-4 flex min-h-14 items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3"
        >
          <span>
            <span className="block text-row font-medium">Create your own first program</span>
            <span className="block text-body text-muted">
              Start from scratch, or let the coach interview you.
            </span>
          </span>
          <span aria-hidden className="text-muted">
            →
          </span>
        </a>
      )}
    </main>
  );
}
