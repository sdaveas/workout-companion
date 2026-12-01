// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AddProgram } from './AddProgram';
import { PasteProgram } from './PasteProgram';
import { Summary } from './Summary';
import { createSession } from '../engine/create';
import { parseProgram } from '../schemas/program';
import { usePrograms } from '../store/programsStore';
import { useSession } from '../store/sessionStore';
import type { Program } from '../engine/types';

/**
 * Wherever a screen offers ChatGPT it must also offer the coach in the app: the in-app
 * path is the shorter one, so on a screen that picks one accent it gets it.
 */

function program(id: string, name: string): Program {
  const parsed = parseProgram(
    JSON.stringify({
      schema_version: 1,
      id,
      name,
      schedule: { days: ['monday'] },
      exercises: [
        {
          id: 'bench-press',
          name: 'Bench Press',
          sets: 3,
          reps: { min: 6, max: 10 },
          rest_seconds: 150,
        },
      ],
    }),
  );
  if (!parsed.ok) throw new Error('fixture is not a program');
  return parsed.program;
}

const href = (element: HTMLElement) => element.getAttribute('href');

beforeEach(() => {
  window.location.hash = '';
});

afterEach(() => {
  cleanup();
  usePrograms.setState({ programs: [], loaded: false });
  useSession.setState({ state: null });
});

describe('the add screen', () => {
  it('puts the coach above ChatGPT, as the one accent fill', () => {
    render(<AddProgram />);

    const coach = screen.getByRole('link', { name: /Talk to the coach/ });
    const chat = screen.getByRole('link', { name: /Talk to ChatGPT/ });

    expect(href(coach)).toBe('#/coach');
    expect(href(chat)).toBe('#/paste');
    expect(coach.className).toContain('bg-accent');
    expect(chat.className).toContain('border-line');
    expect(chat.className).not.toContain('bg-accent');
    // The coach door comes first: the shorter path is the one that gets read.
    expect(coach.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('the paste screen', () => {
  it('offers the coach that needs no pasting, and keeps the ChatGPT step', () => {
    render(<PasteProgram />);

    expect(href(screen.getByRole('link', { name: 'Talk to the coach here' }))).toBe('#/coach');
    expect(href(screen.getByRole('link', { name: 'Open ChatGPT' }))).not.toBe('#/coach');
  });
});

describe('the summary screen', () => {
  /** A finished session in the live store, which is what the screen reads. */
  function finished(programId: string) {
    const state = createSession(program('upper-a', 'Upper A'), Date.now(), 'session-1');
    useSession.setState({
      state: { ...state, programId, status: 'completed', startedAt: Date.now(), finishedAt: Date.now() },
    });
    window.location.hash = '#/summary/session-1';
    render(<Summary />);
  }

  it('links the coach to the session’s program when it still exists', () => {
    usePrograms.setState({ programs: [program('upper-a', 'Upper A')], loaded: true });
    finished('upper-a');

    expect(
      href(screen.getByRole('link', { name: 'Ask the coach about this session' })),
    ).toBe('#/coach/upper-a');
    // The ChatGPT door and its label stay.
    expect(screen.getByRole('button', { name: 'Open ChatGPT with this workout' })).toBeTruthy();
  });

  it('falls back to the plain coach when that program was deleted', () => {
    finished('upper-a');

    expect(
      href(screen.getByRole('link', { name: 'Ask the coach about this session' })),
    ).toBe('#/coach');
  });
});
