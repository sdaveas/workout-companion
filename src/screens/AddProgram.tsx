import { useRef, useState } from 'react';
import { usePrograms } from '../store/programsStore';
import { importBackupFile } from '../lib/importFile';
import { addLinkHash } from '../lib/programLink';
import { parkText } from '../lib/device';

/**
 * The ways a program gets here, behind the list's "+": a coach that interviews you, a
 * builder, a link someone sent, or a file. Each one is a destination, so this screen
 * is just a door.
 */

/**
 * One tap reads the clipboard: a friend's share link opens in this app's storage, and
 * anything else (a program, a chat reply, a ChatGPT link) goes to the paste screen.
 */
async function pasteLink() {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // Refused or unsupported: the paste screen's box takes a long-press paste.
  }
  const link = addLinkHash(text);
  if (link) {
    window.location.hash = link;
    return;
  }
  if (text.trim()) parkText(text);
  window.location.hash = '#/paste';
}
export function AddProgram() {
  const load = usePrograms((s) => s.load);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File) {
    setBusy(true);
    setError(null);
    try {
      const note = await importBackupFile(file);
      await load();
      usePrograms.setState({ notice: note });
      window.location.hash = '#/programs';
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 space-y-3">
      {/* U14: identical outlined doors made the recommended path invisible. Two doors now
          lead with the interview — the coach in the app runs it here, with no brief to
          copy and no reply to paste, so this one is the screen's single accent fill.
          ChatGPT is the second door, outlined like the rest. */}
      <a
        href="#/coach"
        className="pressable flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-accent px-4 py-3 text-ink"
      >
        <span>
          <span className="block text-row font-medium">Talk to the coach</span>
          <span className="block text-body text-ink/70">
            It interviews you here, then writes a program for each day.
          </span>
        </span>
        <span aria-hidden className="text-ink/70">
          →
        </span>
      </a>

      <a
        href="#/paste"
        className="pressable flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3"
      >
        <span>
          <span className="block text-row font-medium">Talk to ChatGPT</span>
          <span className="block text-body text-muted">
            It interviews you, then writes a program for each training day.
          </span>
        </span>
        <span aria-hidden className="text-muted">
          →
        </span>
      </a>

      <button
        type="button"
        onClick={() => void pasteLink()}
        className="pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left"
      >
        <span>
          <span className="block text-row font-medium">Paste a link</span>
          <span className="block text-body text-muted">
            A program someone shared with you. Copy the link first.
          </span>
        </span>
        <span aria-hidden className="text-muted">
          →
        </span>
      </button>

      <a
        href="#/programs/build"
        className="pressable flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3"
      >
        <span>
          <span className="block text-row font-medium">Build your own</span>
          <span className="block text-body text-muted">
            Pick the exercises, set the sets and the days.
          </span>
        </span>
        <span aria-hidden className="text-muted">
          →
        </span>
      </a>

      <button
        type="button"
        disabled={busy}
        onClick={() => fileInput.current?.click()}
        className="pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left disabled:text-muted"
      >
        <span>
          <span className="block text-row font-medium">Import a program</span>
          <span className="block text-body text-muted">
            {busy ? 'Reading the file…' : 'A program json, or a whole backup.'}
          </span>
        </span>
        <span aria-hidden className="text-muted">
          →
        </span>
      </button>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        aria-label="A program or backup file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void pick(file);
          e.target.value = '';
        }}
      />

      {error && (
        <p
          role="alert"
          className="whitespace-pre-line rounded-2xl border border-danger/40 bg-danger/10 px-3 py-2 text-body text-danger"
        >
          {error}
        </p>
      )}

      <p className="pt-1 text-body text-muted">
        Nothing is uploaded. Every program stays in this browser.
      </p>
    </div>
  );
}
