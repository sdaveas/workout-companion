import { afterEach, describe, expect, it, vi } from 'vitest';
import { coachChat } from './client';

/**
 * The stream is stubbed: these tests are about how bytes are reassembled, not about
 * the network. `fetch` is the only seam, and it is replaced wholesale.
 */

const encoder = new TextEncoder();

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

const delta = (text: string) => `data: {"choices":[{"delta":{"content":${JSON.stringify(text)}}}]}\n\n`;

function stub(response: Response) {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(response)));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('coachChat', () => {
  it('reassembles a delta the network cut mid-event', async () => {
    const whole = `${delta('Core ')}${delta('day it is.')}data: [DONE]\n\n`;
    // Cut in the middle of a json key and again in the middle of a word.
    const cut = [whole.slice(0, 34), whole.slice(34, 61), whole.slice(61)];
    stub(new Response(streamOf(cut), { status: 200 }));

    const deltas: string[] = [];
    const reply = await coachChat([{ role: 'user', content: 'core day' }], (t) => deltas.push(t));

    expect(reply).toBe('Core day it is.');
    expect(deltas.join('')).toBe(reply);
  });

  it('ignores keep-alives and non-data lines instead of failing', async () => {
    stub(
      new Response(streamOf([': ping\n\n', 'event: message\n', delta('ok')]), { status: 200 }),
    );
    expect(await coachChat([{ role: 'user', content: 'hi' }], () => {})).toBe('ok');
  });

  it('stops mid-stream when the signal aborts, and keeps what arrived', async () => {
    const controller = new AbortController();
    const fetchStub = vi.fn(() => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(encoder.encode(delta('Par')));
          controller.signal.addEventListener('abort', () => {
            c.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchStub);

    const deltas: string[] = [];
    const pending = coachChat([{ role: 'user', content: 'hi' }], (t) => deltas.push(t), controller.signal);
    // The first delta has to land before the abort, so wait for it.
    await vi.waitFor(() => expect(deltas).toEqual(['Par']));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(deltas.join('')).toBe('Par');
  });

  it('turns a refusal into a sentence with the status and the body', async () => {
    stub(new Response('{"error":"rate limited"}', { status: 429 }));

    const thrown = await coachChat([{ role: 'user', content: 'hi' }], () => {}).then(
      () => null,
      (err: unknown) => err as Error,
    );

    expect(thrown).toBeInstanceOf(Error);
    expect(thrown?.message).toContain('429');
    expect(thrown?.message).toContain('rate limited');
    expect(thrown?.message).toContain('wait a minute');
  });

  it('does not call a spent allowance too many messages', async () => {
    // A budget or the plan's monthly meter also answers 429, and waiting a minute
    // does nothing for either. The body is the only thing that tells them apart.
    stub(new Response('{"error":"Policy budget exceeded"}', { status: 429 }));

    const thrown = await coachChat([{ role: 'user', content: 'hi' }], () => {}).then(
      () => null,
      (err: unknown) => err as Error,
    );

    expect(thrown?.message).toContain('used up its allowance');
    expect(thrown?.message).not.toContain('wait a minute');
  });
});
