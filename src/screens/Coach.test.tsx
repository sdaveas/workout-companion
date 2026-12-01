// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readProposal } from './Coach';
import { Coach } from './Coach';
import { parseProgram } from '../schemas/program';
import { usePrograms } from '../store/programsStore';
import type { Program } from '../engine/types';

/**
 * The card under a reply is only as good as the match: a kept id means "update this
 * program", a new id means "add a copy". And the screen itself has to mount and send,
 * which no other test does.
 */

function program(id: string, name: string, sets: number): Program {
  const parsed = parseProgram(
    JSON.stringify({
      schema_version: 1,
      id,
      name,
      schedule: { days: ['monday'] },
      exercises: [{ id: 'bench-press', name: 'Bench Press', sets, reps: { min: 6, max: 10 }, rest_seconds: 150 }],
    }),
  );
  if (!parsed.ok) throw new Error('fixture is not a program');
  return parsed.program;
}

const block = (text: string) => '```json\n' + text + '\n```';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  usePrograms.setState({ programs: [] });
});

describe('readProposal', () => {
  it('finds nothing to show when the reply holds no program', () => {
    expect(readProposal('Add a core day and keep the rest as it is.', [])).toBeNull();
  });

  it('treats an unknown id as a new program, with no diff', () => {
    const reply = `Here it is.\n${block(program('core-day', 'Core Day', 3).raw)}`;
    const proposal = readProposal(reply, [program('upper-a', 'Upper A', 3)]);
    expect(proposal?.replaces).toBeNull();
    expect(proposal?.changes).toBeNull();
    expect(proposal?.program.name).toBe('Core Day');
  });

  it('diffs against the saved program when the reply keeps its id', () => {
    const saved = program('upper-a', 'Upper A', 3);
    const reply = block(program('upper-a', 'Upper A', 4).raw);
    const proposal = readProposal(reply, [saved]);
    expect(proposal?.replaces?.id).toBe('upper-a');
    expect(proposal?.changes).toEqual(['Bench Press: 3 sets → 4 sets']);
  });

  it('counts the programs it is not showing', () => {
    const reply = block(`[${program('day-a', 'Day A', 3).raw},${program('day-b', 'Day B', 3).raw}]`);
    const proposal = readProposal(reply, []);
    expect(proposal?.program.id).toBe('day-a');
    expect(proposal?.extra).toBe(1);
  });
});

describe('the coach screen', () => {
  it('mounts with a composer', () => {
    render(<Coach />);
    expect(screen.getByRole('heading', { name: 'Coach' })).toBeTruthy();
    expect(screen.getByLabelText('Message to the coach')).toBeTruthy();
  });

  it('sends the program brief as the first turn when the route names a program', async () => {
    usePrograms.setState({ programs: [program('upper-a', 'Upper A', 3)] });

    let sent: { messages: { role: string; content: string }[] } | null = null;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(
            new TextEncoder().encode(
              'data: {"choices":[{"delta":{"content":"Add a core day."}}]}\n\ndata: [DONE]\n\n',
            ),
          );
          c.close();
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    });

    render(<Coach programId="upper-a" />);
    const composer = screen.getByLabelText('Message to the coach');
    fireEvent.change(composer, { target: { value: 'Add a core day' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(screen.getByText('Add a core day.')).toBeTruthy());

    const turns = (sent as unknown as { messages: { role: string; content: string }[] }).messages;
    expect(turns).toHaveLength(2);
    expect(turns[0].role).toBe('user');
    expect(turns[0].content).toContain('## Program');
    expect(turns[0].content).toContain('id: upper-a');
    expect(turns[1]).toEqual({ role: 'user', content: 'Add a core day' });
  });
});
