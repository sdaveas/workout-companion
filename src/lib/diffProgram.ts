import type { Program } from '../engine/types';
import { formatDays } from './format';

/**
 * What a coach's reply would change, in words a lifter reads on a phone. One line per
 * exercise that moves, and one for the name. Order changes collapse into a single line:
 * naming every index would be a wall of numbers nobody reads.
 *
 * `diffChanges` is the same walk with the line kept apart from what it is about, so a
 * card can hang the exercise's drawing beside it. `diffPrograms` is only its text.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

export const repsLabel = (min: number, max: number) => (min === max ? `${min}` : `${min}–${max}`);
export const weightLabel = (kg: number | null, perHand: boolean) => {
  if (kg == null) return 'bodyweight';
  return `${round2(kg)} kg${perHand ? ' per hand' : ''}`;
};
const restLabel = (seconds: number) => (seconds === 0 ? 'no rest' : `${seconds}s rest`);
const joined = (parts: Array<Pick<ChangePart, 'before' | 'after'>>) =>
  parts.map((part) => `${part.before} → ${part.after}`).join(', ');

export type ChangeKind = 'renamed' | 'scheduled' | 'added' | 'changed' | 'removed' | 'reordered';

export interface ChangeItem {
  kind: ChangeKind;
  /** The exercise (or, for `renamed`, the program) the line is about. */
  name: string;
  /** The line as the paste screen reads it. */
  text: string;
  /** The id whose drawing to show: the new one, except for a removal, which keeps the old. */
  exerciseId?: string;
  /**
   * The change in two halves, so a card can strike one and colour the other. `text` is
   * the same halves joined, which is why the two cannot disagree.
   */
  parts?: ChangePart[];
}

export interface ChangePart {
  /** What moved: the word the card puts over the two halves. */
  field: 'sets' | 'reps' | 'weight' | 'rest' | 'name' | 'schedule';
  before: string;
  after: string;
}

export function diffChanges(before: Program, after: Program): ChangeItem[] {
  const changes: ChangeItem[] = [];
  if (before.name !== after.name) {
    const parts: ChangePart[] = [
      { field: 'name', before: `"${before.name}"`, after: `"${after.name}"` },
    ];
    changes.push({ kind: 'renamed', name: after.name, text: `Name: ${joined(parts)}`, parts });
  }

  // The schedule lives in the program, so a coach can move the days too. Report it
  // like every other change instead of showing a card that says nothing changed.
  const beforeDays = formatDays(before.scheduleDays);
  const afterDays = formatDays(after.scheduleDays);
  if (beforeDays !== afterDays) {
    const parts: ChangePart[] = [
      { field: 'schedule', before: beforeDays, after: afterDays },
    ];
    changes.push({
      kind: 'scheduled',
      name: after.name,
      text: `Schedule: ${joined(parts)}`,
      parts,
    });
  }

  const old = new Map(before.exercises.map((e) => [e.id, e]));

  for (const exercise of after.exercises) {
    const was = old.get(exercise.id);
    if (!was) {
      changes.push({
        kind: 'added',
        name: exercise.name,
        text: `${exercise.name}: added`,
        exerciseId: exercise.id,
      });
      continue;
    }
    old.delete(exercise.id);

    const parts: ChangePart[] = [];
    if (was.sets !== exercise.sets) {
      parts.push({ field: 'sets', before: `${was.sets} sets`, after: `${exercise.sets} sets` });
    }
    if (was.reps.min !== exercise.reps.min || was.reps.max !== exercise.reps.max) {
      parts.push({
        field: 'reps',
        before: `${repsLabel(was.reps.min, was.reps.max)} reps`,
        after: `${repsLabel(exercise.reps.min, exercise.reps.max)} reps`,
      });
    }
    const beforeWeight = weightLabel(was.weightKg, was.perHand);
    const afterWeight = weightLabel(exercise.weightKg, exercise.perHand);
    if (beforeWeight !== afterWeight) {
      parts.push({ field: 'weight', before: beforeWeight, after: afterWeight });
    }
    if (was.restSeconds !== exercise.restSeconds) {
      parts.push({
        field: 'rest',
        before: restLabel(was.restSeconds),
        after: restLabel(exercise.restSeconds),
      });
    }
    if (parts.length > 0) {
      changes.push({
        kind: 'changed',
        name: exercise.name,
        text: `${exercise.name}: ${joined(parts)}`,
        exerciseId: exercise.id,
        parts,
      });
    }
  }

  for (const gone of old.values()) {
    changes.push({
      kind: 'removed',
      name: gone.name,
      text: `${gone.name}: removed`,
      exerciseId: gone.id,
    });
  }

  const afterIds = after.exercises.map((e) => e.id);
  const beforeIds = before.exercises.map((e) => e.id);
  const sharedAfter = afterIds.filter((id) => beforeIds.includes(id));
  const sharedBefore = beforeIds.filter((id) => afterIds.includes(id));
  if (sharedAfter.join() !== sharedBefore.join()) {
    changes.push({ kind: 'reordered', name: after.name, text: 'Order of the exercises changed' });
  }

  return changes;
}

export function diffPrograms(before: Program, after: Program): string[] {
  return diffChanges(before, after).map((change) => change.text);
}
