import type { Program, Weekday } from '../engine/types';

export interface DraftExercise {
  name: string;
  sets: number;
  repsMin: number;
  repsMax: number;
  weightKg: string;
  perHand: boolean;
  restSeconds: number;
  /** Break before the next exercise; equal to restSeconds unless changed. */
  nextRestSeconds: number;
}

export interface ProgramDraft {
  name: string;
  /** Empty = no fixed day; the program stays a one-off. */
  days: Weekday[];
  exercises: DraftExercise[];
}

export const emptyExercise = (): DraftExercise => ({
  name: '',
  sets: 3,
  repsMin: 8,
  repsMax: 12,
  weightKg: '',
  perHand: false,
  restSeconds: 90,
  nextRestSeconds: 90,
});

/** A new program starts with nothing in it; the first exercise is the user's to add. */
export const emptyDraft = (): ProgramDraft => ({
  name: 'My workout',
  days: [],
  exercises: [],
});

export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'program';

/**
 * The weight field is free text so "bodyweight" can be typed as written on a program.
 * Returns null for bodyweight/empty, a number for "20" and "20kg", and the raw text for
 * anything else — the importer then says "expected number, received string" instead of the
 * meaningless "received null" that NaN turns into when JSON-encoded.
 */
function parseWeight(raw: string): number | string | null {
  // A Greek/European keyboard types "5,6"; the importer only speaks JSON numbers.
  const text = raw.trim().toLowerCase().replace(/kg$/, '').replace(',', '.').trim();
  if (!text || ['bw', 'bodyweight', 'body weight', 'body-weight'].includes(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : raw.trim();
}

/**
 * Draft → the exact JSON the importer accepts. The builder never bypasses the schema,
 * so a program that cannot be created by hand also cannot be created here.
 */
/** An existing program → the builder's form, so Edit can reuse the same screen. */
export function draftFromProgram(program: Program): ProgramDraft {
  return {
    name: program.name,
    days: program.scheduleDays,
    exercises: program.exercises.map((e) => ({
      name: e.name,
      sets: e.sets,
      repsMin: e.reps.min,
      repsMax: e.reps.max,
      weightKg: e.weightKg == null ? '' : String(e.weightKg),
      perHand: e.perHand,
      restSeconds: e.restSeconds,
      nextRestSeconds: e.nextRestSeconds,
    })),
  };
}

export function buildProgramJson(draft: ProgramDraft, id?: string, base?: Program): string {
  const program = {
    schema_version: 1,
    // Keep the existing id when updating, even if the name changed.
    id: id ?? slug(draft.name),
    name: draft.name.trim(),
    // The form does not edit these, so an edit must not drop them.
    ...(base?.description ? { description: base.description } : {}),
    ...(base?.estimatedDurationMinutes
      ? { estimated_duration_minutes: base.estimatedDurationMinutes }
      : {}),
    ...(draft.days.length > 0 ? { schedule: { days: draft.days } } : {}),
    exercises: draft.exercises
      .filter((e) => e.name.trim())
      .map((e, i) => {
        const kg = parseWeight(e.weightKg);
        const instructions =
          base?.exercises.find((x) => x.name.trim() === e.name.trim())?.instructions ?? [];
        return {
          id: slug(e.name) || `exercise-${i + 1}`,
          name: e.name.trim(),
          sets: e.sets,
          reps: { min: e.repsMin, max: e.repsMax },
          ...(e.perHand ? { per_hand: true } : {}),
          ...(kg != null ? { weight: { value: kg, unit: 'kg' } } : {}),
          rest_seconds: e.restSeconds,
          next_exercise_rest_seconds: e.nextRestSeconds,
          ...(instructions.length > 0 ? { instructions } : {}),
        };
      }),
  };

  return JSON.stringify(program, null, 2);
}
