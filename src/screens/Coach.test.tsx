// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProposalCard, readProposal } from './Coach';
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
  localStorage.clear();
  vi.unstubAllGlobals();
  usePrograms.setState({ programs: [], loaded: false });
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
    expect(proposal?.changes?.map((c) => c.text)).toEqual(['Bench Press: 3 sets → 4 sets']);
  });

  it('counts the programs it is not showing', () => {
    const reply = block(`[${program('day-a', 'Day A', 3).raw},${program('day-b', 'Day B', 3).raw}]`);
    const proposal = readProposal(reply, []);
    expect(proposal?.program.id).toBe('day-a');
    expect(proposal?.extra).toBe(1);
  });
});

/** Upper A, and optionally a leg curl the app has no drawing for. */
function upperA(sets: number, legCurl: boolean): Program {
  const parsed = parseProgram(
    JSON.stringify({
      schema_version: 1,
      id: 'upper-a',
      name: 'Upper A',
      schedule: { days: ['monday'] },
      exercises: [
        {
          id: 'bench-press',
          name: 'Bench Press',
          sets,
          reps: { min: 6, max: 10 },
          weight: { value: 60, unit: 'kg' },
          rest_seconds: 150,
        },
        ...(legCurl
          ? [
              {
                id: 'leg-curl',
                name: 'Leg Curl',
                sets: 3,
                reps: { min: 12, max: 15 },
                rest_seconds: 60,
              },
            ]
          : []),
      ],
    }),
  );
  if (!parsed.ok) throw new Error('fixture is not a program');
  return parsed.program;
}

describe('the proposal card', () => {
  function card(reply: string, saved: Program[] = []) {
    const proposal = readProposal(reply, saved);
    if (!proposal) throw new Error('fixture is not a proposal');
    return render(
      <ProposalCard
        proposal={proposal}
        saving={false}
        onApply={() => {}}
        onDiscard={() => {}}
        onChange={() => {}}
      />,
    );
  }

  it('gives every exercise of a new program the drawing and the numbers', () => {
    const { container } = card(block(upperA(3, true).raw));
    const rows = container.querySelectorAll('li');
    expect(rows).toHaveLength(2);
    // A drawing for the lift the app knows, a neutral bar for the one it does not.
    // Both are aria-hidden, so the row still reads as text without them.
    expect(rows[0].querySelector('[aria-hidden]')).toBeTruthy();
    expect(rows[0].querySelector('path')).toBeNull();
    expect(rows[1].querySelector('[aria-hidden]')).toBeTruthy();
    expect(rows[1].querySelector('path')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();
    expect(screen.getByText('3×6–10 · 60 kg')).toBeTruthy();
    expect(screen.getByText('3×12–15')).toBeTruthy();
  });

  it('names the category of every pair, not only the exercise', () => {
    const bench = (sets: number, min: number, max: number) => {
      const parsed = parseProgram(
        JSON.stringify({
          schema_version: 1,
          id: 'upper-a',
          name: 'Upper A',
          exercises: [
            { id: 'bench', name: 'Bench Press', sets, reps: { min, max }, rest_seconds: 150 },
          ],
        }),
      );
      if (!parsed.ok) throw new Error('fixture is not a program');
      return parsed.program;
    };

    const { container } = card(block(bench(4, 8, 12).raw), [bench(3, 6, 10)]);
    const row = container.querySelector('li') as HTMLElement;
    expect(row.textContent).toContain('Bench Press');
    expect(row.textContent).toContain('Sets');
    expect(row.textContent).toContain('Reps');
    // Two categories, two lines, each with its own before and after.
    expect(row.querySelectorAll('s')).toHaveLength(2);
  });

  it('shows only what moved when it updates a saved program', () => {
    const update = card(block(upperA(4, true).raw), [upperA(3, true)]);
    const rows = update.container.querySelectorAll('li');
    expect(rows).toHaveLength(1);
    // Split into the half that goes and the half that replaces it, so they can be
    // struck and coloured; the sentence is still the same one the paste screen reads.
    expect(rows[0].textContent).toBe('Bench PressSets3 sets → 4 sets');
    // The category, so the row says what moved before it says how.
    expect(rows[0].textContent).toContain('Sets');
    expect(rows[0].querySelector('s')?.textContent).toBe('3 sets');
    expect(rows[0].querySelector('s')?.className).toContain('text-danger');
    expect(rows[0].querySelector('span.text-good')?.textContent).toBe('4 sets');
    expect(rows[0].querySelector('[aria-hidden]')).toBeTruthy();
    cleanup();

    // A removed lift keeps its drawing, so the row reads next to the lift it names.
    const removal = card(block(upperA(3, false).raw), [upperA(3, true)]);
    const [row] = Array.from(removal.container.querySelectorAll('li'));
    expect(row.textContent).toBe('Leg Curlremoved');
    expect(row.querySelector('.line-through')).toBeTruthy();
    expect(row.querySelector('[aria-hidden]')).toBeTruthy();
  });

  it('shows a schedule edit instead of claiming nothing changed', () => {
    const withDays = (days: string[]) => {
      const parsed = parseProgram(
        JSON.stringify({
          schema_version: 1,
          id: 'upper-a',
          name: 'Upper A',
          schedule: { days },
          exercises: [
            { id: 'bench-press', name: 'Bench Press', sets: 3, reps: { min: 6, max: 10 }, rest_seconds: 150 },
          ],
        }),
      );
      if (!parsed.ok) throw new Error('fixture is not a program');
      return parsed.program;
    };

    const view = card(block(withDays(['tuesday', 'thursday']).raw), [withDays(['monday'])]);
    expect(view.container.querySelector('li')?.textContent).toBe('Daysmon → tue, thu');
    expect(screen.getByText(/The schedule changes from mon to tue, thu/)).toBeTruthy();
  });
});

describe('the coach screen', () => {
  it('mounts with a composer', () => {
    render(<Coach />);
    expect(screen.getByRole('heading', { name: 'Coach' })).toBeTruthy();
    expect(screen.getByLabelText('Message to the coach')).toBeTruthy();
  });

  /** Stub the stream so `send()` resolves with one sentence, and hand back the turns. */
  function stubReply() {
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
    return () => (sent as unknown as { messages: { role: string; content: string }[] }).messages;
  }

  it('sends every program and the history as the first turn, even with no deep link', async () => {
    usePrograms.setState({
      programs: [program('upper-a', 'Upper A', 3), program('core-day', 'Core Day', 2)],
      loaded: true,
    });
    const turns = stubReply();

    render(<Coach />);
    fireEvent.change(screen.getByLabelText('Message to the coach'), {
      target: { value: 'Add a core day' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(screen.getByText('Add a core day.')).toBeTruthy());

    const sent = turns();
    expect(sent).toHaveLength(2);
    expect(sent[0].content).toContain('## Programs');
    expect(sent[0].content).toContain('id: upper-a');
    expect(sent[0].content).toContain('id: core-day');
    expect(sent[0].content).toContain('## History');
    expect(sent[0].content).not.toContain('## Focus');
    expect(sent[1]).toEqual({ role: 'user', content: 'Add a core day' });
    // The brief is still one hidden line, not a bubble, and it no longer claims a count.
    expect(screen.getByText(/all programs and recent history/i)).toBeTruthy();
  });

  it('names the deep-linked program as a focus hint without dropping the rest', async () => {    usePrograms.setState({
      programs: [program('upper-a', 'Upper A', 3), program('core-day', 'Core Day', 2)],
      loaded: true,
    });
    const turns = stubReply();

    render(<Coach programId="upper-a" />);
    fireEvent.change(screen.getByLabelText('Message to the coach'), {
      target: { value: 'Add a core day' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(screen.getByText('Add a core day.')).toBeTruthy());

    const brief = turns()[0].content;
    expect(brief).toContain('## Focus\nupper-a');
    expect(brief).toContain('id: core-day');
    expect(brief.indexOf('## Focus')).toBeLessThan(brief.indexOf('## Programs'));
    expect(turns()[1]).toEqual({ role: 'user', content: 'Add a core day' });
  });
});

describe('the choices under a reply', () => {
  /** Stream one canned reply, and hand back the last body the app sent. */
  function stub(reply: string) {
    let sent: { messages: { role: string; content: string }[] } | null = null;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(
            new TextEncoder().encode(
              `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`,
            ),
          );
          c.close();
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    });
    return () => (sent as unknown as { messages: { role: string; content: string }[] }).messages;
  }

  const asking = 'How many days a week?\n```options\n["Two days","Three days"]\n```';

  async function ask(reply: string) {
    const sent = stub(reply);
    render(<Coach />);
    fireEvent.change(screen.getByLabelText('Message to the coach'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.queryByLabelText('Message to the coach')).toBeTruthy());
    return sent;
  }

  it('turns the options block into buttons and keeps it out of the bubble', async () => {
    await ask(asking);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Two days' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Three days' })).toBeTruthy();
    // The fence is data, not something to read in the chat.
    expect(screen.queryByText(/```/)).toBeNull();
    expect(screen.getByText('How many days a week?')).toBeTruthy();
  });

  it('leaves Send off until there is something to send', async () => {
    await ask(asking);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Two days' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
  });

  it("sends one tapped choice with the chat's own Send button", async () => {
    const sent = await ask(asking);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Three days' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Three days' }));
    expect(screen.getByRole('button', { name: 'Three days' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(sent().at(-1)).toEqual({ role: 'user', content: 'Three days' }));
  });

  it('sends every ticked choice as one reply', async () => {
    const sent = await ask(asking);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Three days' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Two days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Three days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(sent().at(-1)).toEqual({ role: 'user', content: 'Two days\nThree days' }),
    );
  });

  it('sends the ticks and the typed words together', async () => {
    const sent = await ask(asking);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Three days' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Three days' }));
    fireEvent.change(screen.getByLabelText('Message to the coach'), {
      target: { value: 'but keep Sunday free' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(sent().at(-1)).toEqual({
        role: 'user',
        content: 'Three days\nbut keep Sunday free',
      }),
    );
  });

  it('untangles a choice that is tapped twice', async () => {
    await ask(asking);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Two days' })).toBeTruthy());

    const chip = screen.getByRole('button', { name: 'Two days' });
    fireEvent.click(chip);
    fireEvent.click(chip);

    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
  });

  it('forgets the ticks once the reply is sent', async () => {
    await ask(asking);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Two days' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Two days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Two days' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Two days' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('writes the choices out as a list when the buttons are turned off', async () => {
    localStorage.setItem('wc:coach-buttons', 'off');
    await ask(asking);

    await waitFor(() => expect(screen.getByText(/1\. Two days/)).toBeTruthy());
    expect(screen.getByText(/2\. Three days/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Choose a reply' })).toBeNull();
  });

  it('remembers the switch across visits', async () => {
    const { unmount } = render(<Coach />);
    fireEvent.click(screen.getByRole('button', { name: /Answer buttons on/ }));
    expect(localStorage.getItem('wc:coach-buttons')).toBe('off');
    unmount();

    render(<Coach />);
    expect(screen.getByRole('button', { name: /Answer buttons off/ })).toBeTruthy();
  });

  it('follows the newest line as the reply arrives', async () => {
    // jsdom has no scrollIntoView at all, which is why the screen calls it optionally.
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;

    await ask('Two days a week is plenty to start.');

    await waitFor(() => expect(scroll).toHaveBeenCalled());
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('offers no buttons when the reply has no options block', async () => {
    await ask('Two days a week is plenty to start.');

    await waitFor(() => expect(screen.getByText('Two days a week is plenty to start.')).toBeTruthy());
    expect(screen.queryByRole('group', { name: 'Choose a reply' })).toBeNull();
  });
});
