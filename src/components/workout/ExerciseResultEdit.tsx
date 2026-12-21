import { useState } from 'react';
import type { ExerciseRecord, ProgramExercise } from '../../engine/types';
import { Button } from '../ui/Button';
import { CompactStepper } from './SetEntry';

export interface ExerciseResultValue {
  sets: number;
  /** One rep count per set, in order. */
  reps: number[];
}

/**
 * Correct what a finished exercise actually did: its set count and each set's reps.
 * The program is untouched; this only rewrites the log. Used on the break after an
 * exercise and on the summary, including one reopened from history.
 */
export function ExerciseResultEdit({
  exercise,
  record,
  onSave,
  onClose,
}: {
  exercise: ProgramExercise;
  record: ExerciseRecord;
  onSave: (value: ExerciseResultValue) => void;
  onClose: () => void;
}) {
  const factor = exercise.perHand ? 2 : 1;
  const initialSets = Math.max(1, Math.ceil(record.sets.length / factor));
  const fallbackReps =
    record.sets.find((s) => s.completed && s.actualReps != null)?.actualReps ??
    record.sets.find((s) => s.actualReps != null)?.actualReps ??
    exercise.reps.max;

  const [setCount, setSetCount] = useState(initialSets);
  const [setReps, setSetReps] = useState<number[]>(() =>
    Array.from({ length: initialSets }, (_, i) => record.sets[i * factor]?.actualReps ?? fallbackReps),
  );

  const skipped = (i: number) => {
    const rows = record.sets.slice(i * factor, i * factor + factor);
    return rows.length > 0 && rows.every((s) => s.skipped && !s.completed);
  };

  function changeSetCount(next: number) {
    const count = Math.max(1, Math.min(20, next));
    setSetCount(count);
    setSetReps((prev) => {
      if (count <= prev.length) return prev.slice(0, count);
      const fill = prev.at(-1) ?? fallbackReps;
      return [...prev, ...Array.from({ length: count - prev.length }, () => fill)];
    });
  }

  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-ink">
      <div className="mx-auto flex min-h-full max-w-md flex-col px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <p className="text-label uppercase tracking-label text-muted">Correct the exercise</p>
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
          What you actually did, set by set
          {exercise.perHand ? ' · each set is both hands' : ''}
        </p>

        <div className="mt-4 rounded-2xl border border-line bg-surface px-4 py-2">
          <CompactStepper
            label="Sets"
            value={setCount}
            display={String(setCount)}
            step={1}
            min={1}
            onChange={changeSetCount}
          />
          <div className="divide-y divide-line border-t border-line">
            {Array.from({ length: setCount }, (_, i) => {
              if (skipped(i)) {
                return (
                  <p key={i} className="py-2 text-body text-muted">
                    Set {i + 1} · skipped
                  </p>
                );
              }
              const value = setReps[i] ?? fallbackReps;
              return (
                <CompactStepper
                  key={i}
                  label={`Set ${i + 1}`}
                  value={value}
                  display={String(value)}
                  step={1}
                  min={0}
                  onChange={(next) =>
                    setSetReps((prev) => prev.map((reps, j) => (j === i ? next : reps)))
                  }
                />
              );
            })}
          </div>
        </div>

        <p className="mt-3 text-body text-muted">
          The program itself does not change; this is what goes in the log.
        </p>

        <div className="mt-auto flex gap-2 pt-6">
          <Button className="h-12 flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="h-12 flex-[2]"
            onClick={() =>
              onSave({
                sets: setCount,
                reps: Array.from({ length: setCount }, (_, i) => setReps[i] ?? fallbackReps),
              })
            }
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
