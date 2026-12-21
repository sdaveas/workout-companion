import { useEffect, useRef } from 'react';
import { dueAction } from '../engine/auto';
import type { WorkoutState } from '../engine/types';
import { useSession } from '../store/sessionStore';

const RUNNING: WorkoutState['status'][] = ['exercise_active', 'resting', 'exercise_complete'];

/**
 * Drives auto mode: one dispatch per tick, never a loop, never a clock read (the
 * `now` passed in comes from `useNow`; the store stamps the event).
 *
 * Auto stays on through a locked screen and every button. The page is idle while
 * hidden, so the first visible tick sees the absence as one gap and advances at most
 * one stage; the next stage is anchored at that moment, never a cascade.
 */
export function useAutoAdvance(state: WorkoutState | null, now: number): void {
  const dispatch = useSession((s) => s.dispatch);
  const lastTick = useRef<number | null>(null);
  const lastNow = useRef<number | null>(null);

  useEffect(() => {
    if (!state) return;
    if (state.mode !== 'auto' || !RUNNING.includes(state.status)) {
      lastTick.current = null;
      return;
    }
    if (document.visibilityState !== 'visible') return;
    if (lastNow.current === now) return;
    lastNow.current = now;

    if (lastTick.current == null) {
      lastTick.current = now;
      return;
    }
    lastTick.current = now;

    const action = dueAction(state, now);
    if (action) dispatch(action);
  }, [state, now, dispatch]);
}
