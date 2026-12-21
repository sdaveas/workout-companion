import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Thumb } from '../components/exercise/Thumb';
import { coachChat, type ChatTurn } from '../lib/ai/client';
import { parseOptions, replyText } from '../lib/ai/blocks';
import { coachContext } from '../lib/coachContext';
import { extractJsonBlocks } from '../lib/chatPrompt';
import {
  diffChanges,
  repsLabel,
  weightLabel,
  type ChangeItem,
  type ChangePart,
} from '../lib/diffProgram';
import { formatDays } from '../lib/format';
import { uniqueId, uniqueName, withIdentity } from '../lib/identity';
import { withDays } from '../lib/schedule';
import { parseProgram } from '../schemas/program';
import { saveProgram } from '../storage/programs';
import { usePrograms } from '../store/programsStore';
import { useSession } from '../store/sessionStore';
import { navigate } from '../hooks/useHashRoute';
import type { Program } from '../engine/types';

/**
 * The coach, in the app, next to the diff it produced.
 *
 * The chat is the same loop the paste box runs, minus the copy: the reply streams in,
 * its json block is read by the same extractor, and what it would change is shown
 * before anything is written. Apply is `PasteProgram`'s call — `saveProgram()` then
 * reload the store — so there is one write path in the app, not two.
 *
 * `#/coach` opens with the user's whole situation: every saved program and the recent
 * history across all of them. `#/coach/<programId>` adds one line naming that program —
 * a focus hint, not a filter, so a change to one day is judged against the rest.
 */

interface Proposal {
  program: Program;
  /** What would change, when the reply updates a saved program; null for a new one. */
  changes: ChangeItem[] | null;
  /** The saved program this replaces, when the reply kept its id. */
  replaces: Program | null;
  /** More programs in the same reply, which this card does not show. */
  extra: number;
}

/** The first program in a reply, and what it would do to the one saved here. */
export function readProposal(text: string, saved: Program[]): Proposal | null {
  const parsed = extractJsonBlocks(text).flatMap((block) => {
    const result = parseProgram(block);
    return result.ok ? [result.program] : [];
  });
  if (parsed.length === 0) return null;

  const program = parsed[0];
  const replaces = saved.find((p) => p.id === program.id) ?? null;
  return {
    program,
    changes: replaces ? diffChanges(replaces, program) : null,
    replaces,
    extra: parsed.length - 1,
  };
}

const aborted = (err: unknown) =>
  err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');

/**
 * The reply buttons, on unless turned off: a tap is faster than typing "three days"
 * on a phone. Off, the choices are a plain list in the reply, which is what to use
 * when the wording matters more than the taps.
 */
const BUTTONS_KEY = 'wc:coach-buttons';

function readButtons(): boolean {
  try {
    return localStorage.getItem(BUTTONS_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function Coach({ programId }: { programId?: string }) {
  const programs = usePrograms((s) => s.programs);
  const programsLoaded = usePrograms((s) => s.loaded);
  const load = usePrograms((s) => s.load);
  const loadHistory = useSession((s) => s.loadHistory);

  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [buttons, setButtons] = useState(readButtons);
  /** Which chips are ticked. Empty is the resting state. */
  const [picked, setPicked] = useState<string[]>([]);
  const [streaming, setStreaming] = useState('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [saving, setSaving] = useState(false);
  const [brief, setBrief] = useState<string | null>(null);

  const abort = useRef<AbortController | null>(null);
  /** What the model has sent so far, kept outside state so a stop can commit it. */
  const partial = useRef('');
  const alive = useRef(true);
  const seeded = useRef(false);
  const [historyReady, setHistoryReady] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const program = programId ? (programs.find((p) => p.id === programId) ?? null) : null;

  // The brief carries every program and the recent history, so both have to exist
  // first — the history store is filled by the screens that show it, and a shared
  // `#/coach` link has none.
  useEffect(() => {
    let on = true;
    void loadHistory().then(() => {
      if (on) setHistoryReady(true);
    });
    return () => {
      on = false;
    };
  }, [loadHistory]);

  // The brief is the first user turn, not a question in the box: it is a wall of
  // context and it reads as one in a bubble.
  useEffect(() => {
    if (seeded.current || !historyReady || !programsLoaded) return;
    seeded.current = true;
    setBrief(
      coachContext({
        programs,
        sessions: useSession.getState().history,
        focus: programId ?? null,
      }),
    );
  }, [programId, programs, programsLoaded, historyReady]);

  // The conversation follows the newest line, unless the user has scrolled up to read
  // something — then it stays put until they come back down. `atBottom` is tracked on
  // scroll because by the time the effect runs the DOM has already grown, which makes
  // "are we near the bottom now?" always answer yes.
  const atBottom = useRef(true);
  useEffect(() => {
    const onScroll = () => {
      const bottom = window.scrollY + window.innerHeight;
      atBottom.current = bottom >= document.documentElement.scrollHeight - 160;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (atBottom.current) end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages, streaming, proposal, error]);

  // Leaving the screen cancels the stream: a reply nobody is reading is a bill, and
  // the component is gone by the time it would land.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      abort.current?.abort();
    };
  }, []);

  async function send(text: string) {
    const typed = text.trim();
    // A tapped choice is part of the message, not a replacement for it: "All of them"
    // plus "and put it on Wednesday" is one answer, and it is what gets sent.
    const chosen = picked.filter(Boolean);
    if ((!typed && chosen.length === 0) || busy) return;
    const content = [...chosen, typed].filter(Boolean).join('\n');

    // The brief is built by the effect once history has loaded, but a tap before that
    // must not send a question stripped of its context.
    const attached =
      brief ??
      coachContext({ programs, sessions: useSession.getState().history, focus: programId ?? null });

    const next: ChatTurn[] = [...messages];
    if (attached && messages.length === 0) {
      next.push({ role: 'user', content: attached });
      // The bubble list hides the brief behind a one-line note; mark it as such.
      if (!brief) setBrief(attached);
    }
    next.push({ role: 'user', content });

    setMessages(next);
    setInput('');
    setPicked([]);
    setProposal(null);
    setError(null);
    setBusy(true);
    setStreaming('');
    partial.current = '';

    const controller = new AbortController();
    abort.current = controller;
    try {
      const reply = await coachChat(
        next,
        (delta) => {
          partial.current += delta;
          setStreaming(partial.current);
        },
        controller.signal,
      );
      if (!alive.current) return;
      setMessages([...next, { role: 'assistant', content: reply }]);
      setProposal(readProposal(reply, programs));
    } catch (err) {
      if (!alive.current) return;
      // A stop keeps what arrived: the user cut the reply short, not the question.
      if (partial.current) setMessages([...next, { role: 'assistant', content: partial.current }]);
      if (!aborted(err)) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (alive.current) {
        setStreaming('');
        setBusy(false);
      }
      abort.current = null;
    }
  }

  /** `PasteProgram`'s two calls, in its order: write, then reload the store. */
  async function apply() {
    if (!proposal) return;
    setSaving(true);
    setError(null);
    try {
      if (proposal.replaces) {
        // The days stay as they were set here: a chat never sees the schedule chips.
        const next =
          proposal.program.scheduleDays.length === 0
            ? withDays(proposal.program, proposal.replaces.scheduleDays)
            : proposal.program;
        await saveProgram(next, { replace: true });
        await load();
        usePrograms.setState({ notice: `Program "${next.name}" updated.` });
        setProposal(null);
        navigate(`#/program/${next.id}`);
        return;
      }

      const names = programs.map((p) => p.name);
      const ids = programs.map((p) => p.id);
      const name = uniqueName(proposal.program.name, names);
      const program = withIdentity(proposal.program, name, uniqueId(name, ids));
      await saveProgram(program);
      await load();
      usePrograms.setState({ notice: `Program "${name}" added.` });
      setProposal(null);
      navigate(`#/program/${program.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function askForChanges() {
    setInput('Change this: ');
    composer.current?.focus();
  }

  // The last thing the coach said may offer a handful of replies. Only the newest
  // reply, and only while nothing is in flight — an old chip row is a trap, since
  // tapping it would answer a question that has moved on.
  const last = messages[messages.length - 1];
  const choices =
    buttons && !busy && !streaming && last?.role === 'assistant'
      ? parseOptions(last.content)
      : [];

  function toggleButtons() {
    const next = !buttons;
    setButtons(next);
    setPicked([]);
    try {
      localStorage.setItem(BUTTONS_KEY, next ? 'on' : 'off');
    } catch {
      // Private mode: the setting lasts for this visit, which is enough.
    }
  }

  return (
    <main className="mx-auto max-w-md px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <ScreenHeader
        back={
          program
            ? { to: `#/program/${program.id}`, label: 'Program', compact: true }
            : { to: '#/', label: 'Home', compact: true }
        }
        title={<h1 className="text-label font-semibold uppercase tracking-label">Coach</h1>}
      />

      {programId && !program && (
        <p className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 text-body text-muted">
          {programs.length === 0 ? 'No program is saved here yet.' : 'That program is not saved here.'}
        </p>
      )}

      <section className="mt-4 space-y-3" aria-live="polite">
        {messages.length === 0 && !busy && (
          <p className="rounded-xl border border-line bg-surface px-4 py-3 text-body text-muted">
            Ask about days, equipment or what a program should change. The coach proposes a program;
            this screen shows what it would change, and nothing is saved until you tap Apply.
          </p>
        )}

        {messages.map((turn, i) =>
          turn.content === brief ? (
            <p key={i} className="text-label uppercase tracking-label text-muted">
              {program ? `Focus: ${program.name} · ` : ''}all programs and recent history
            </p>
          ) : (
            <Bubble key={i} role={turn.role} text={turn.content} buttons={buttons} />
          ),
        )}

        {streaming && <Bubble role="assistant" text={streaming} caret buttons={buttons} />}
        {busy && !streaming && <p className="text-body text-muted">Thinking…</p>}

        {choices.length > 0 && (
          <div role="group" aria-label="Choose a reply" className="flex flex-wrap gap-2 pt-1">
            {choices.map((choice) => {
              const on = picked.includes(choice);
              return (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setPicked(on ? picked.filter((c) => c !== choice) : [...picked, choice])
                  }
                  className={`min-h-11 rounded-full border px-4 text-body font-medium ${
                    on ? 'border-accent bg-accent text-ink' : 'border-accent/60 bg-surface'
                  }`}
                >
                  {choice}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {error && (
        <p
          role="alert"
          className="mt-4 whitespace-pre-line rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-body text-danger"
        >
          {error}
        </p>
      )}

      {proposal && (
        <ProposalCard
          proposal={proposal}
          saving={saving}
          onApply={() => void apply()}
          onDiscard={() => setProposal(null)}
          onChange={askForChanges}
        />
      )}

      {!navigator.onLine && (
        <p className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 text-body text-muted">
          You are offline. The coach needs a connection — everything else in the app works without
          one.
        </p>
      )}

      <div ref={end} aria-hidden />

      {/* Pinned while the chat scrolls, like Start on a program. */}
      <div className="sticky bottom-0 -mx-5 mt-2 bg-ink px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
          className="flex items-end gap-2"
        >
          <textarea
            ref={composer}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter is a new line; a phone keyboard's return is
              // the send key anyway.
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(input);
              }
            }}
            aria-label="Message to the coach"
            placeholder="Ask the coach, or describe a program"
            rows={2}
            className="max-h-40 min-h-12 flex-1 resize-none rounded-xl border border-line bg-field px-3 py-3 text-body outline-none placeholder:text-muted focus:ring-2 focus:ring-accent"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => abort.current?.abort()}
              className="h-12 shrink-0 rounded-xl border border-line px-4 text-body font-semibold"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() && picked.length === 0}
              // The proposal card takes the fill while it is on screen; Send waits outlined.
              className={`h-12 shrink-0 rounded-xl px-4 text-body font-semibold ${
                proposal
                  ? 'border border-line disabled:opacity-40'
                  : 'bg-accent text-ink disabled:bg-surface disabled:text-muted'
              }`}
            >
              Send
            </button>
          )}
        </form>
        <button
          type="button"
          onClick={toggleButtons}
          className="min-h-11 w-full text-label uppercase tracking-label text-muted"
        >
          Answer buttons {buttons ? 'on' : 'off'}
        </button>
      </div>
    </main>
  );
}

function Bubble({
  role,
  text,
  caret = false,
  buttons = false,
}: {
  role: ChatTurn['role'];
  text: string;
  caret?: boolean;
  /** Draw the choices as chips instead of writing them out. */
  buttons?: boolean;
}) {
  const mine = role === 'user';
  const shown = mine ? text : replyText(text, buttons);
  if (!mine && !shown) return null;
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <p
        className={`max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-body ${
          mine ? 'bg-accent text-ink' : 'border border-line bg-surface'
        }`}
      >
        {shown}
        {caret && <span aria-hidden>▍</span>}
      </p>
    </div>
  );
}

/**
 * One line of either list on the card: the drawing, then what it says. Both the new
 * program and the diff use it, so the two branches stay the same card. The thumb is
 * decoration — every row still reads as text without it.
 */
function Row({
  name,
  thumb = false,
  muted = false,
  children,
}: {
  name: string;
  thumb?: boolean;
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <li className={`flex items-center gap-3 ${muted ? 'text-muted' : ''}`}>
      {thumb && <Thumb name={name} />}
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** The word beside each pair, so a row says what moved before it says how. */
const FIELD: Record<ChangePart['field'], string> = {
  name: 'Name',
  schedule: 'Days',
  sets: 'Sets',
  reps: 'Reps',
  weight: 'Weight',
  rest: 'Rest',
};

/** One change, read as a before and an after rather than as a sentence. */
function ChangeLine({ change }: { change: ChangeItem }) {
  if (change.kind === 'reordered') {
    return <p className="text-body text-muted">{change.text}</p>;
  }

  return (
    <>
      {/* A rename or schedule move is about the program, so its field label stands
          in for the name. */}
      {change.kind !== 'renamed' && change.kind !== 'scheduled' && (
        <p
          className={`truncate text-row font-medium ${
            change.kind === 'removed' ? 'text-danger line-through' : ''
          }`}
        >
          {change.name}
        </p>
      )}
      {change.parts ? (
        change.parts.map((part) => (
          <p key={part.field} className="flex items-baseline gap-2 text-body">
            <span className="w-14 shrink-0 text-label uppercase tracking-label text-muted">
              {FIELD[part.field]}
            </span>
            <span>
              <Part part={part} />
            </span>
          </p>
        ))
      ) : (
        <p className={`text-body ${change.kind === 'added' ? 'text-good' : 'text-muted'}`}>
          {change.kind === 'added' ? 'added' : 'removed'}
        </p>
      )}
    </>
  );
}

/** The half that is going, and the half that replaces it. */
function Part({ part }: { part: ChangePart }) {
  return (
    <>
      <s className="text-danger">{part.before}</s>
      <span className="text-muted" aria-hidden>
        {' → '}
      </span>
      <span className="text-good">{part.after}</span>
    </>
  );
}

/** What the reply would change, with the three answers a lifter needs. */
export function ProposalCard({
  proposal,
  saving,
  onApply,
  onDiscard,
  onChange,
}: {
  proposal: Proposal;
  saving: boolean;
  onApply: () => void;
  onDiscard: () => void;
  onChange: () => void;
}) {
  const { program, changes, replaces, extra } = proposal;
  const sets = program.exercises.reduce((n, e) => n + e.sets, 0);

  return (
    <section className="mt-4 rounded-xl border border-accent/50 bg-surface p-4">
      <p className="text-label uppercase tracking-label text-muted">
        {replaces ? 'That is a change to a saved program' : 'That is a new program'}
      </p>
      <h2 className="mt-1 text-screen font-semibold">{program.name}</h2>
      <p className="text-body text-muted">
        {program.exercises.length} exercise{program.exercises.length === 1 ? '' : 's'} · {sets} set
        {sets === 1 ? '' : 's'} · {formatDays(program.scheduleDays)}
      </p>

      {changes === null ? (
        <ul className="mt-3 space-y-3">
          {program.exercises.map((e) => (
            <Row key={e.id} name={e.name} thumb>
              <p className="truncate text-row font-medium">{e.name}</p>
              <p className="text-body text-muted">
                {e.sets}×{repsLabel(e.reps.min, e.reps.max)}
                {e.weightKg != null && ` · ${weightLabel(e.weightKg, e.perHand)}`}
              </p>
            </Row>
          ))}
        </ul>
      ) : (
        <div className="mt-3 rounded-lg border border-line bg-field px-3 py-2">
          <p className="text-label uppercase tracking-label text-muted">What changes</p>
          {changes.length === 0 ? (
            <p className="mt-1 text-body text-muted">
              Nothing. This is the program as it is saved here.
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-body">
              {changes.map((change, i) => (
                <Row
                  key={`${change.kind}:${change.name}:${i}`}
                  name={change.name}
                  // `reordered`/`renamed` name nothing you could draw.
                  thumb={change.exerciseId !== undefined}
                  muted={change.kind === 'reordered'}
                >
                  <ChangeLine change={change} />
                </Row>
              ))}
            </ul>
          )}
        </div>
      )}

      {extra > 0 && (
        <p className="mt-2 text-body text-muted">
          The reply holds {extra} more program{extra === 1 ? '' : 's'}. Ask for one at a time, or
          paste the reply into Programs instead.
        </p>
      )}

      <p className="mt-3 text-body text-muted">
        {replaces ? (
          program.scheduleDays.length === 0 ||
          (program.scheduleDays.length === replaces.scheduleDays.length &&
            program.scheduleDays.every((day) => replaces.scheduleDays.includes(day))) ? (
            <>This replaces the copy saved here. The days you picked stay as they are.</>
          ) : (
            <>
              This replaces the copy saved here. The schedule changes from{' '}
              {formatDays(replaces.scheduleDays)} to {formatDays(program.scheduleDays)}.
            </>
          )
        ) : (
          <>Its ids are checked first: a clash becomes a copy, never an overwrite.</>
        )}
      </p>

      <button
        type="button"
        disabled={saving}
        onClick={onApply}
        className="mt-3 h-12 w-full rounded-xl bg-accent text-body font-semibold text-ink disabled:bg-surface disabled:text-muted"
      >
        {saving ? 'Saving…' : replaces ? `Update "${replaces.name}"` : 'Add to my programs'}
      </button>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={onDiscard}
          className="h-11 flex-1 rounded-xl border border-line text-body text-muted"
        >
          Discard
        </button>
        <button
          type="button"
          onClick={onChange}
          className="h-11 flex-1 rounded-xl border border-line text-body"
        >
          Ask for changes
        </button>
      </div>
    </section>
  );
}
