import { useEffect, useRef, useState } from 'react';
import type { Program } from '../../engine/types';
import { useProgramDraft } from '../../hooks/useProgramDraft';
import { NumField as Num } from '../ui/NumField';
import { DayChips } from './DayChips';
import { ExercisePicker } from './ExercisePicker';

export function ProgramBuilder({
  initial,
  onDone,
}: { initial?: Program; onDone?: () => void } = {}) {
  const {
    draft,
    patch,
    patchExercise,
    addFromLibrary,
    addBlank,
    removeExercise,
    moveExercise,
    ready,
    commit,
  } = useProgramDraft(initial);
  /**
   * The row just added: scroll to it and put the cursor where the next tap would go.
   * A library pick arrives with a name, so the cursor starts at Sets; a row added by
   * hand has no name yet and starts there.
   */
  const nameRefs = useRef<Array<HTMLInputElement | null>>([]);
  const setRefs = useRef<Array<HTMLInputElement | null>>([]);
  const rowRefs = useRef<Array<HTMLLIElement | null>>([]);
  const [focus, setFocus] = useState<{ index: number; field: 'name' | 'sets' } | null>(null);
  useEffect(() => {
    if (!focus) return;
    const row = rowRefs.current[focus.index];
    const el = (focus.field === 'name' ? nameRefs : setRefs).current[focus.index];
    setFocus(null);
    // The whole row to the top of the screen, so "Exercise N" is the first line under
    // the status bar and everything below it is the new exercise.
    row?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    el?.focus({ preventScroll: true });
  }, [focus]);

  async function create() {
    // Only leave the form when the program was actually written, or the user loses
    // everything they typed on a validation error.
    if (await commit()) onDone?.();
  }

  return (
    <section className="mt-6">
      <p className="text-label uppercase tracking-label text-muted">
        {initial ? `Editing "${initial.name}"` : 'Build a program'}
      </p>
      <div className="mt-4 space-y-3">
        <label className="block">
          <span className="text-label uppercase tracking-label text-muted">Program name</span>
          <input
            value={draft.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder="Workout C"
            className="mt-1 h-12 w-full rounded-lg bg-field px-3 outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <div className="block">
          <span className="text-label uppercase tracking-label text-muted">Days</span>
          <div className="mt-1">
            <DayChips days={draft.days} onChange={(days) => patch({ days })} />
          </div>
        </div>
      </div>

      <ul className="mt-5 space-y-4">
        {draft.exercises.map((ex, i) => (
          <li
            key={i}
            ref={(node) => {
              rowRefs.current[i] = node;
            }}
            className="border-t border-line pt-4 first:border-0 first:pt-0"
          >
            <div className="flex items-start gap-2">
              <label className="block flex-1">
                <span className="text-label uppercase tracking-label text-muted">
                  Exercise {i + 1}
                </span>
                <input
                  ref={(el) => {
                    nameRefs.current[i] = el;
                  }}
                  value={ex.name}
                  onChange={(e) => patchExercise(i, { name: e.target.value })}
                  placeholder="Type exercise name"
                  className="mt-1 h-12 w-full rounded-lg bg-field px-3 outline-none focus:ring-2 focus:ring-accent"
                />
              </label>
              <div className="mt-5 flex gap-1">
                <button
                  type="button"
                  aria-label={`Move ${ex.name || `exercise ${i + 1}`} up`}
                  disabled={i === 0}
                  onClick={() => moveExercise(i, -1)}
                  className="h-12 w-11 rounded-lg bg-field text-muted disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move ${ex.name || `exercise ${i + 1}`} down`}
                  disabled={i === draft.exercises.length - 1}
                  onClick={() => moveExercise(i, 1)}
                  className="h-12 w-11 rounded-lg bg-field text-muted disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${ex.name || `exercise ${i + 1}`}`}
                  onClick={() => removeExercise(i)}
                  className="h-12 w-11 rounded-lg bg-field text-danger"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <Num
                inputRef={(el) => {
                  setRefs.current[i] = el;
                }}
                label="Sets"
                value={ex.sets}
                min={1}
                onChange={(sets) => patchExercise(i, { sets })}
              />
              <Num
                label="Reps min"
                value={ex.repsMin}
                min={1}
                onChange={(repsMin) => patchExercise(i, { repsMin })}
              />
              <Num
                label="Reps max"
                value={ex.repsMax}
                min={1}
                onChange={(repsMax) => patchExercise(i, { repsMax })}
              />
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <label className="block">
                <span className="block min-h-7 text-label uppercase tracking-label text-muted">
                  Weight kg
                </span>
                <input
                  inputMode="decimal"
                  value={ex.weightKg}
                  onChange={(e) => patchExercise(i, { weightKg: e.target.value })}
                  onFocus={(e) => e.currentTarget.select()}
                  placeholder="bodyweight"
                  className="mt-1 h-11 w-full rounded-lg bg-field px-2 text-center tabular-nums outline-none focus:ring-2 focus:ring-accent"
                />
              </label>
              <Num
                label="Rest s"
                value={ex.restSeconds}
                max={600}
                onChange={(restSeconds) => patchExercise(i, { restSeconds })}
              />
              <Num
                label="Next rest s"
                value={ex.nextRestSeconds}
                max={600}
                onChange={(nextRestSeconds) => patchExercise(i, { nextRestSeconds })}
              />
            </div>

            <label className="mt-2 flex min-h-11 items-center gap-2 text-body">
              <input
                type="checkbox"
                checked={ex.perHand}
                onChange={(e) => patchExercise(i, { perHand: e.target.checked })}
                className="h-6 w-6 shrink-0 appearance-none rounded border border-line bg-field accent-accent checked:border-accent checked:bg-accent"
              />
              Repeat for each hand
            </label>
          </li>
        ))}
      </ul>

      <ExercisePicker
        onPick={(name) => {
          const index = addFromLibrary(name);
          if (index >= 0) setFocus({ index, field: 'sets' });
        }}
        onNew={() => setFocus({ index: addBlank(), field: 'name' })}
      />

      <button
        type="button"
        disabled={!ready}
        onClick={() => void create()}
        className="mt-4 h-12 w-full rounded-xl border border-line text-body font-semibold text-accent disabled:text-muted"
      >
        {initial ? 'Update program' : 'Create program'}
      </button>

      {/* Room under the last row, or the page cannot scroll far enough to put a freshly
          added exercise at the top of the screen. */}
      <div aria-hidden className="h-[60vh]" />
    </section>
  );
}
