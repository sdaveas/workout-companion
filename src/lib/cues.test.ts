// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeAudioContext {
  state: string = 'running';
  currentTime = 0;
  destination = {};
  oscillators: number[] = [];
  resumed = 0;
  createOscillator() {
    this.oscillators.push(1);
    return {
      type: '',
      frequency: { value: 0 },
      connect: (node: unknown) => node,
      start: () => undefined,
      stop: () => undefined,
    };
  }
  createGain() {
    return {
      gain: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined },
      connect: (node: unknown) => node,
    };
  }
  resume() {
    this.resumed++;
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

let vibrate: ReturnType<typeof vi.fn>;
/** Every context the module has made, oldest first. A dead one is replaced, not fixed. */
let made: FakeAudioContext[];

/** Each import subscribes listeners; a fresh document per test keeps them apart. */
const baseDocument = document;

const latest = () => made[made.length - 1];
const notes = () => made.reduce((n, c) => n + c.oscillators.length, 0);
const resumes = () => made.reduce((n, c) => n + c.resumed, 0);

beforeEach(() => {
  localStorage.clear();
  vibrate = vi.fn();
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  made = [];
  vi.stubGlobal('document', baseDocument.implementation.createHTMLDocument(''));
  vi.stubGlobal('AudioContext', function () {
    const ctx = new FakeAudioContext();
    made.push(ctx);
    return ctx;
  });
  vi.resetModules();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'vibrate');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const load = async () => (await import('./cues')).cue;

const visibility = (state: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('cue', () => {
  it('asks iOS to mix cues over music, and re-asks whenever a context is replaced', async () => {
    const session = { type: 'auto' };
    Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true });
    const cue = await load();
    cue('set');
    expect(session.type).toBe('ambient');
    session.type = 'playback';
    latest().state = 'interrupted';
    cue('set');
    expect(made.length).toBe(2);
    expect(session.type).toBe('ambient');
    Reflect.deleteProperty(navigator, 'audioSession');
  });

  it('spots a context left running with a stopped clock without a visibility change', async () => {
    const perf = vi.spyOn(performance, 'now');
    let clock = 1000;
    perf.mockImplementation(() => clock);
    const cue = await load();
    cue('set');
    const dead = latest();
    // Focus went elsewhere: wall time passed, the audio clock never moved.
    clock = 5000;
    cue('set');
    expect(dead.state).toBe('closed');
    expect(made.length).toBe(2);
    expect(notes()).toBe(2);
  });

  it('confirms a logged set with one short buzz and one blip', async () => {
    const cue = await load();
    cue('set');
    expect(vibrate).toHaveBeenCalledWith(120);
    expect(notes()).toBe(1);
  });

  it('plays a forced cue even with both switches off', async () => {
    const cue = await load();
    localStorage.setItem('wc:sound', '0');
    localStorage.setItem('wc:vibrate', '0');
    cue('set', true);
    expect(notes()).toBe(1);
    expect(vibrate).toHaveBeenCalledWith(120);
  });

  it('replaces a context iOS left interrupted instead of trying to revive it', async () => {
    const cue = await load();
    cue('set');
    const dead = latest();
    dead.state = 'interrupted';
    cue('set');
    // A fresh context, made in the same call, is the only recovery that works.
    expect(made.length).toBe(2);
    expect(dead.state).toBe('closed');
    expect(notes()).toBe(2);
  });

  it('replaces a context that claims to be running while its clock is stopped', async () => {
    const cue = await load();
    cue('set');
    const dead = latest();
    dead.currentTime = 12;
    visibility('hidden');
    // Away, and the clock never moved: dead even though its state says running.
    visibility('visible');
    expect(made.length).toBe(2);
    expect(dead.state).toBe('closed');
  });

  it('leaves a context that kept its clock running alone', async () => {
    const cue = await load();
    cue('set');
    latest().currentTime = 12;
    visibility('hidden');
    latest().currentTime = 30;
    visibility('visible');
    expect(made.length).toBe(1);
    expect(latest().state).toBe('running');
  });

  it('replaces a context left suspended after another app took the audio session', async () => {
    const cue = await load();
    cue('set');
    const dead = latest();
    visibility('hidden');
    dead.state = 'suspended';
    dead.currentTime = 12;
    visibility('visible');
    expect(dead.state).toBe('closed');
    expect(made.length).toBe(2);
  });

  it('replaces a context whose clock moved briefly, then froze while hidden', async () => {
    const perf = vi.spyOn(performance, 'now');
    let clock = 1000;
    perf.mockImplementation(() => clock);
    const cue = await load();
    cue('set');
    const dead = latest();
    visibility('hidden');
    // iOS lets the clock tick for a moment before parking it.
    dead.currentTime = 0.2;
    clock = 11000;
    visibility('visible');
    expect(dead.state).toBe('closed');
    expect(made.length).toBe(2);
  });

  it('discards a context whose resume fails, so the next cue builds a fresh one', async () => {
    const cue = await load();
    cue('set');
    const dead = latest();
    dead.state = 'suspended';
    dead.resume = () => Promise.reject(new Error('blocked'));
    cue('set');
    await vi.waitFor(() => expect(dead.state).toBe('closed'));
    cue('set');
    expect(made.length).toBe(2);
    expect(notes()).toBe(2);
  });

  it('resumes a context that was made before any tap', async () => {
    const cue = await load();
    cue('set');
    latest().state = 'suspended';
    cue('set');
    await vi.waitFor(() => expect(resumes()).toBe(1));
    expect(notes()).toBe(2);
    expect(made.length).toBe(1);
  });

  it('counts down: two notes at ten, one per second at three, two and one', async () => {
    const cue = await load();
    cue('ten');
    expect(notes()).toBe(2);
    cue('tick');
    cue('tick');
    cue('tick');
    expect(notes()).toBe(5);
    expect(vibrate).toHaveBeenLastCalledWith(60);
  });

  it('marks the end with the two-note pattern', async () => {
    const cue = await load();
    cue('end');
    expect(vibrate).toHaveBeenCalledWith([200, 100, 200]);
    expect(notes()).toBe(2);
  });

  it('honours each switch on its own', async () => {
    localStorage.setItem('wc:vibrate', '0');
    const cue = await load();

    cue('set');
    expect(vibrate).not.toHaveBeenCalled();
    expect(notes()).toBe(1);

    localStorage.setItem('wc:sound', '0');
    cue('set');
    expect(notes()).toBe(1);
  });
});
