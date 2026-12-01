import { describe, expect, it } from 'vitest';
import type { Program, WorkoutState } from '../engine/types';
import { createSession } from '../engine/create';
import { reduce } from '../engine/reduce';
import type { SessionRow } from '../storage/db';
import { parseProgram } from '../schemas/program';
import { coachContext, COACH_CONTEXT_MAX_CHARS, COACH_CONTEXT_MAX_SESSIONS } from './coachContext';

function program(
  id: string,
  name: string,
  opts: { days?: string[]; description?: string; cues?: string[] } = {},
): Program {
  const exercises = Array.from({ length: 6 }, (_, i) => ({
    id: `ex-${i}`,
    name: `Exercise ${i}`,
    sets: 3,
    reps: { min: 6, max: 10 },
    rest_seconds: 90,
    ...(opts.cues ? { instructions: opts.cues } : {}),
  }));
  const parsed = parseProgram(
    JSON.stringify({
      schema_version: 1,
      id,
      name,
      ...(opts.description ? { description: opts.description } : {}),
      ...(opts.days ? { schedule: { days: opts.days } } : {}),
      exercises,
    }),
  );
  if (!parsed.ok) throw new Error('fixture is not a program');
  return parsed.program;
}

/** A finished session of the given program: start, one set, finish. */
function session(for_: Program, at: number, id: string, notes?: string): SessionRow {
  let state: WorkoutState = reduce(createSession(for_, at, id), { type: 'START', now: at });
  state = reduce(state, { type: 'COMPLETE_SET', reps: 8, weightKg: 40, now: at + 60_000 });
  state = reduce(state, { type: 'FINISH', now: at + 1_800_000 });
  if (notes) state = reduce(state, { type: 'SET_NOTES', notes, now: at + 2_000_000 });
  return {
    id,
    stateVersion: 1,
    programId: for_.id,
    programName: for_.name,
    status: state.status,
    startedAt: at,
    finishedAt: at + 1_800_000,
    state,
  };
}

const upper = program('upper-a', 'Upper A', { days: ['monday', 'thursday'] });
const lower = program('lower-b', 'Lower B');

describe('coachContext', () => {
  it('says plainly when there is nothing saved and nothing logged', () => {
    const brief = coachContext({ programs: [], sessions: [], now: Date.UTC(2026, 11, 1) });
    expect(brief).toContain('## Programs\nNothing saved yet.');
    expect(brief).toContain('## History\nNothing logged yet.');
    expect(brief).toContain('## What I want');
    expect(brief).not.toContain('## Focus');
  });

  it('lists the program, its days and its json', () => {
    const brief = coachContext({ programs: [upper], sessions: [] });
    expect(brief).toContain('## Programs\nid: upper-a\nname: Upper A\nschedule: mon, thu\n');
    expect(brief).toContain(upper.raw);
  });

  it('calls a program with no day unscheduled', () => {
    expect(coachContext({ programs: [lower], sessions: [] })).toContain('schedule: unscheduled');
  });

  it('carries every saved program, one blank line apart', () => {
    const many = [upper, lower, program('push-c', 'Push C')];
    const brief = coachContext({ programs: many, sessions: [] });
    for (const p of many) expect(brief).toContain(`id: ${p.id}`);
    expect(brief).toContain(`${upper.raw}\n\nid: lower-b`);
  });

  it('prefixes each history line with the program it came from, newest first', () => {
    const brief = coachContext({
      programs: [upper, lower],
      sessions: [
        session(upper, Date.UTC(2026, 10, 1), 'old', 'older note'),
        session(lower, Date.UTC(2026, 10, 9), 'new', 'newer note'),
      ],
    });
    expect(brief).toMatch(/\nLower B · .*newer note/);
    expect(brief).toMatch(/\nUpper A · .*older note/);
    expect(brief.indexOf('newer note')).toBeLessThan(brief.indexOf('older note'));
  });

  it(`keeps the last ${COACH_CONTEXT_MAX_SESSIONS} sessions and drops the rest`, () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      session(upper, Date.UTC(2026, 0, 1) + i * 86_400_000, `s${i}`, `note ${i}`),
    );
    const brief = coachContext({ programs: [upper], sessions: rows });
    expect(brief.match(/Upper A · /g)).toHaveLength(COACH_CONTEXT_MAX_SESSIONS);
    expect(brief).toContain('note 39');
    expect(brief).not.toContain('note 19');
  });

  it('names the program the deep link came from, without hiding the others', () => {
    const brief = coachContext({ programs: [upper, lower], sessions: [], focus: 'lower-b' });
    expect(brief).toContain('## Focus\nlower-b');
    // Near the top: before the programs, not after the history.
    expect(brief.indexOf('## Focus')).toBeLessThan(brief.indexOf('## Programs'));
    expect(brief).toContain('id: upper-a');
  });

  it('12 programs and 200 sessions still fit, with every program named', () => {
    const programs = Array.from({ length: 12 }, (_, i) =>
      program(`prog-${i}`, `Program ${i}`, { days: ['monday'], cues: ['one', 'two', 'three'] }),
    );
    const rows = Array.from({ length: 200 }, (_, i) =>
      session(programs[i % 12], Date.UTC(2026, 0, 1) + i * 3_600_000, `s${i}`, `note ${i}`),
    );
    const brief = coachContext({ programs, sessions: rows, now: Date.UTC(2026, 11, 1) });
    expect(brief.length).toBeLessThan(COACH_CONTEXT_MAX_CHARS);
    for (const p of programs) expect(brief).toContain(`id: ${p.id}`);
  });

  it('drops the oldest sessions before it touches the programs', () => {
    const programs = Array.from({ length: 3 }, (_, i) =>
      program(`prog-${i}`, `Program ${i}`, { description: 'about it', cues: ['one'] }),
    );
    const rows = Array.from({ length: 40 }, (_, i) => {
      const p = programs[i % 3];
      return session(p, Date.UTC(2026, 0, 1) + i * 86_400_000, `s${i}`, `${'n'.repeat(1200)} ${i}`);
    });
    const brief = coachContext({ programs, sessions: rows });
    expect(brief.length).toBeLessThan(COACH_CONTEXT_MAX_CHARS);
    // Descriptions survive: the cheapest thing to cut goes first.
    expect(brief).toContain('"description"');
    expect(brief).toContain('nnnn 39');
    expect(brief).not.toContain('nnnn 0 ');
    // Fewer than the cap: the budget, not the cap, is what dropped these.
    const kept = brief.match(/nnnn \d+/g) ?? [];
    expect(kept.length).toBeLessThan(COACH_CONTEXT_MAX_SESSIONS);
    expect(kept.length).toBeGreaterThan(10);
    for (const p of programs) expect(brief).toContain(`id: ${p.id}`);
  });

  it('drops descriptions before it drops a program', () => {
    const programs = Array.from({ length: 12 }, (_, i) =>
      program(`prog-${i}`, `Program ${i}`, { description: `about ${i} ${'d'.repeat(2400)}` }),
    );
    const brief = coachContext({ programs, sessions: [] });
    expect(brief.length).toBeLessThan(COACH_CONTEXT_MAX_CHARS);
    expect(brief).not.toContain('"description"');
    for (const p of programs) expect(brief).toContain(`id: ${p.id}`);
  });

  it('truncates the cues last', () => {
    const cues = Array.from({ length: 4 }, (_, i) => `cue ${i} ${'c'.repeat(140)}`);
    const programs = Array.from({ length: 12 }, (_, i) =>
      program(`prog-${i}`, `Program ${i}`, { cues }),
    );
    const brief = coachContext({ programs, sessions: [] });
    expect(brief.length).toBeLessThan(COACH_CONTEXT_MAX_CHARS);
    expect(brief).toContain('cue 0 ');
    expect(brief).not.toContain('cue 1 ');
    for (const p of programs) expect(brief).toContain(`id: ${p.id}`);
  });
});
