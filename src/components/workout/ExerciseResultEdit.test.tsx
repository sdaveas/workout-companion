// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ExerciseResultEdit } from './ExerciseResultEdit';
import type { ExerciseRecord, ProgramExercise } from '../../engine/types';

afterEach(cleanup);

const exercise: ProgramExercise = {
  id: 'push-ups',
  name: 'Push-ups',
  sets: 3,
  reps: { min: 8, max: 12 },
  weightKg: null,
  perHand: false,
  restSeconds: 60,
  nextRestSeconds: 60,
  instructions: [],
  commonMistakes: [],
  equipment: [],
  muscleGroups: [],
  imageUrl: null,
};

const record: ExerciseRecord = {
  exerciseId: 'push-ups',
  name: 'Push-ups',
  skipped: false,
  skippedAt: null,
  completedAt: 1000,
  sets: [10, 8, 12].map((reps, i) => ({
    setNumber: i + 1,
    side: null,
    targetReps: { min: 8, max: 12 },
    targetWeightKg: null,
    actualReps: reps,
    actualWeightKg: null,
    completed: true,
    skipped: false,
    completedAt: 1000,
  })),
};

describe('ExerciseResultEdit', () => {
  it('starts from each set’s own reps and saves individual edits', () => {
    const onSave = vi.fn();
    render(
      <ExerciseResultEdit exercise={exercise} record={record} onSave={onSave} onClose={() => {}} />,
    );

    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Increase Set 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase Sets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith({ sets: 4, reps: [10, 9, 12, 12] });
  });
});
