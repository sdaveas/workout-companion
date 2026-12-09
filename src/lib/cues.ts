const SOUND = 'wc:sound';
const VIBRATE = 'wc:vibrate';

/** Preferences are read at the call site, not held in React state: a cue fires from an
    effect, and reading localStorage a few times a set is cheaper than threading props. */
const enabled = (key: string) => localStorage.getItem(key) !== '0';

export type Cue =
  /** A set was logged. */
  | 'set'
  /** Ten seconds left on the running clock. */
  | 'ten'
  /** Three, two, one. */
  | 'tick'
  /** The clock ran out. */
  | 'end';

let audio: AudioContext | null = null;

/** `currentTime` when the page was last hidden, for spotting a stopped clock. */
let hiddenAt: number | null = null;

function context(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  audio ??= new AudioContext();
  return audio;
}

const settled = (p: Promise<unknown>) =>
  Promise.race([p, new Promise<void>((resolve) => setTimeout(resolve, 250))]);

/**
 * Bring the context back after another app took the audio session.
 *
 * A plain `resume()` is not enough on iOS. WebKit parks the context as `interrupted`
 * (a state the spec does not have), and it can also report `running` while its clock
 * is stopped — every note written into it is silent. The documented workaround is a
 * `suspend()`/`resume()` cycle, so that is what this does, and it decides "stopped"
 * from `currentTime` rather than trusting `state`.
 */
async function wake(): Promise<void> {
  const ac = context();
  if (!ac) return;
  const frozen = ac.state === 'running' && hiddenAt !== null && ac.currentTime - hiddenAt < 0.05;
  hiddenAt = null;
  if (ac.state === 'running' && !frozen) return;
  try {
    // Rejects when the context is interrupted; the resume below is the point.
    await settled(ac.suspend());
  } catch {
    /* already interrupted */
  }
  try {
    await settled(ac.resume());
  } catch {
    /* no gesture yet: the next tap, or a cue, tries again */
  }
}

if (typeof window !== 'undefined') {
  // Just creating the context inside a tap is what unlocks it on iOS. The recovery
  // itself lives in `wake`, which the same tap runs as well; without it, a context
  // that came back "running" but silent would stay silent.
  window.addEventListener('pointerdown', () => {
    void wake();
  });

  document.addEventListener('visibilitychange', () => {
    const ac = audio;
    if (!ac) return;
    if (document.visibilityState === 'hidden') hiddenAt = ac.currentTime;
    else void wake();
  });
}

function blip(ac: AudioContext, freq: number, start: number, dur: number) {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  // Ramped, not switched: a square edge on a phone speaker clicks.
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.3, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

const TONES: Record<Cue, Array<[freq: number, at: number, dur: number]>> = {
  // A logged set is a single confirmation, the countdown is a rising ladder: short
  // and high so three of them in a row do not sound like one long note.
  set: [[880, 0, 0.12]],
  // Two rising notes: one blip at 220ms was still easy to miss mid-rep, and the
  // pitch change separates it from the ticks and from the end pair.
  ten: [
    [740, 0, 0.14],
    [880, 0.16, 0.14],
  ],
  tick: [[990, 0, 0.06]],
  end: [
    [660, 0, 0.12],
    [660, 0.22, 0.18],
  ],
};

const BUZZ: Record<Cue, number | number[]> = {
  set: 120,
  ten: 80,
  tick: 60,
  end: [200, 100, 200],
};

function play(ac: AudioContext, kind: Cue) {
  const at = ac.currentTime;
  for (const [freq, offset, dur] of TONES[kind]) blip(ac, freq, at + offset, dur);
}

function tone(kind: Cue) {
  const ac = context();
  if (!ac) return;
  if (ac.state === 'running') {
    play(ac, kind);
    return;
  }
  // A note written into a context that is not running is silent and gone, so the
  // recovery runs first and the cue plays after it.
  void wake()
    .then(() => play(ac, kind))
    .catch(() => undefined);
}

function buzz(kind: Cue) {
  navigator.vibrate?.(BUZZ[kind]);
}

/** Both channels honour their own switch. `force` is for the switch itself: turning
    one on plays a cue before the new preference has reached localStorage. */
export function cue(kind: Cue, force = false): void {
  if (force || enabled(VIBRATE)) buzz(kind);
  if (force || enabled(SOUND)) tone(kind);
}

export const canVibrate = () =>
  typeof navigator !== 'undefined' &&
  'vibrate' in navigator &&
  // Desktop Chrome exposes the API and does nothing with it; only touch devices
  // have something to buzz.
  window.matchMedia('(pointer: coarse)').matches;
