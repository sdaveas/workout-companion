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
/** Wall clock at the same moment: a context can advance a little, then freeze. */
let hiddenWall: number | null = null;

const now = () => (typeof performance !== 'undefined' ? performance.now() : null);

function discard(ac: AudioContext) {
  if (audio !== ac) return;
  audio = null;
  try {
    void ac.close();
  } catch {
    /* already gone */
  }
}

/**
 * The context to play into, replacing a dead one.
 *
 * iOS does not give the audio session back cleanly. WebKit parks the context as
 * `interrupted` or `suspended` (a state the spec does not have for a backgrounded
 * context), and it can also report `running` while its clock has stopped; in all
 * those cases `resume()` stops working for the rest of the session (WebKit bug
 * 273511, and the suspend/resume workaround makes it worse on some versions).
 * Nothing survives between cues here — every note is its own oscillator — so the
 * dead context is closed and a new one is created in the same call, inside whatever
 * tap or timer needed it.
 */
function context(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  const state = audio ? String(audio.state) : null;
  const audioElapsed =
    audio && hiddenAt !== null ? (audio as AudioContext).currentTime - hiddenAt : 0;
  const wallNow = now();
  const wallElapsed =
    hiddenWall !== null && wallNow !== null ? wallNow - hiddenWall : 0;
  const frozen =
    state === 'running' &&
    hiddenAt !== null &&
    (audioElapsed < 0.05 || (wallElapsed > 250 && audioElapsed < wallElapsed / 2));
  // A context that was suspended by leaving the app stays silent if resumed on iOS;
  // replace it. The `hiddenAt` check keeps a brand-new, never-unlocked context on the
  // ordinary resume path below.
  const parked = state === 'suspended' && hiddenAt !== null;
  if (audio && (state === 'interrupted' || state === 'closed' || frozen || parked)) {
    discard(audio);
  }
  hiddenAt = null;
  hiddenWall = null;
  audio ??= new AudioContext();
  // A context made before any tap starts suspended; resume is what a gesture unlocks.
  if (audio.state !== 'running') {
    const ac = audio;
    void ac.resume().catch(() => discard(ac));
  }
  return audio;
}

if (typeof window !== 'undefined') {
  // Creating the context inside a tap is what unlocks audio on iOS, and the same call
  // replaces one that another app killed.
  window.addEventListener('pointerdown', () => {
    context();
  });

  document.addEventListener('visibilitychange', () => {
    if (!audio) return;
    if (document.visibilityState === 'hidden') {
      hiddenAt = audio.currentTime;
      hiddenWall = now();
      return;
    }
    // Back: repair now, so the cue that fires a second later has something to play into.
    context();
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
  // A note written into a context that is not running is silent and gone, so it waits
  // for the resume the gesture started.
  void ac.resume()
    .then(() => {
      if (audio === ac) play(ac, kind);
    })
    .catch(() => discard(ac));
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
