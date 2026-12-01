import type { Program } from '../engine/types';
import type { SessionRow } from '../storage/db';
import { formatDate, formatDays } from './format';
import { WANT_NEW, WANT_REVIEW, dateOf, sessionLines } from './coachBrief';

/**
 * The brief the in-app coach always starts with: every saved program and the recent
 * history across all of them, not one program on a deep link.
 *
 * `coachBrief` stays the paste path — one program, twelve sessions, short enough for a
 * clipboard and a URL. This one is bigger, so it has a budget and a way to shrink.
 */

/** Past this the model starts skimming and the request gets expensive. */
export const COACH_CONTEXT_MAX_CHARS = 24_000;

/** Twenty sessions across the programs is a few weeks of training. */
export const COACH_CONTEXT_MAX_SESSIONS = 20;

/** How much of a program's json survives: 1 as saved, 2 no descriptions, 3 one cue. */
type Detail = 1 | 2 | 3;

type JsonProgram = {
  description?: unknown;
  exercises?: { description?: unknown; instructions?: unknown }[];
};

/**
 * The program as the coach reads it. The raw text is what the user saved, so it is
 * only rebuilt when the budget forces the descriptions or the cues out.
 */
function programJson(raw: string, detail: Detail): string {
  if (detail === 1) return raw;
  let parsed: JsonProgram;
  try {
    parsed = JSON.parse(raw) as JsonProgram;
  } catch {
    // ponytail: an unparseable raw is already broken; shrinking it is not our job.
    return raw;
  }
  if (!parsed || typeof parsed !== 'object') return raw;

  delete parsed.description;
  for (const exercise of parsed.exercises ?? []) {
    if (!exercise || typeof exercise !== 'object') continue;
    delete exercise.description;
    if (detail >= 3 && Array.isArray(exercise.instructions)) {
      exercise.instructions = exercise.instructions.slice(0, 1);
    }
  }
  return JSON.stringify(parsed);
}

/** "Mon, Thu", or the word the app uses everywhere for a program with no day. */
function scheduleOf(program: Program): string {
  return program.scheduleDays.length === 0 ? 'unscheduled' : formatDays(program.scheduleDays);
}

function programsBlock(programs: Program[], detail: Detail): string {
  if (programs.length === 0) return '## Programs\nNothing saved yet.';
  const blocks = programs.map(
    (program) =>
      `id: ${program.id}\nname: ${program.name}\nschedule: ${scheduleOf(program)}\n${programJson(program.raw, detail)}`,
  );
  return `## Programs\n${blocks.join('\n\n')}`;
}

function historyBlock(sessions: SessionRow[]): string {
  const lines = sessions.flatMap((row) => sessionLines(row, { programFirst: true }));
  return lines.length > 0 ? `## History\n${lines.join('\n')}` : '## History\nNothing logged yet.';
}

function render({
  programs,
  sessions,
  now,
  focus,
  detail,
}: {
  programs: Program[];
  sessions: SessionRow[];
  now: number;
  focus: string | null;
  detail: Detail;
}): string {
  // Deliberately no URL here, unlike `briefHead`: the in-app coach cannot open one and
  // reads its protocol from its own system prompt. A "follow the link" line made it
  // answer "I can't open links" instead of coaching.
  const blocks = [`Today is ${formatDate(now)}.`];
  // A deep link names the program the user came from. It is a hint, not a filter:
  // every program is still here, so the coach can see a change in its context.
  if (focus) blocks.push(`## Focus\n${focus}`);
  blocks.push(programsBlock(programs, detail));
  blocks.push(historyBlock(sessions));
  blocks.push(`## What I want\n${programs.length > 0 ? WANT_REVIEW : WANT_NEW}`);
  return blocks.join('\n\n');
}

/**
 * Every saved program plus the last twenty sessions across all of them. Over budget,
 * the oldest sessions go first, then the descriptions, then the cues — no program is
 * ever dropped, because a change to one has to be judged against the rest.
 */
export function coachContext({
  programs,
  sessions,
  now = Date.now(),
  focus = null,
}: {
  programs: Program[];
  sessions: SessionRow[];
  now?: number;
  focus?: string | null;
}): string {
  const recent = [...sessions].sort((a, b) => dateOf(b) - dateOf(a));

  let count = Math.min(recent.length, COACH_CONTEXT_MAX_SESSIONS);
  let detail: Detail = 1;
  let brief = render({ programs, sessions: recent.slice(0, count), now, focus, detail });

  while (brief.length > COACH_CONTEXT_MAX_CHARS && count > 0) {
    count -= 1;
    brief = render({ programs, sessions: recent.slice(0, count), now, focus, detail });
  }
  while (brief.length > COACH_CONTEXT_MAX_CHARS && detail < 3) {
    detail = (detail + 1) as Detail;
    brief = render({ programs, sessions: recent.slice(0, count), now, focus, detail });
  }

  // A dozen six-exercise programs fit comfortably at detail 3; if they ever do not,
  // an oversized brief still beats a brief that hides a program.
  return brief;
}
