import { useEffect, useRef, useState } from 'react';
import { exportParts, importFromDrive, importParts, type Parts } from '../../lib/transfer';

function Check({
  on,
  label,
  hint,
  onChange,
}: {
  on: boolean;
  label: string;
  hint: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex h-14 cursor-pointer items-center gap-3 rounded-xl border border-line px-4">
      <input
        type="checkbox"
        checked={on}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-accent"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-body">{label}</span>
        <span className="block text-body text-muted">{hint}</span>
      </span>
    </label>
  );
}

/**
 * Import or export, in one place: tick what travels, then pick the door. The
 * checkboxes decide both the file name and what is read back, so a
 * programs-only copy can never overwrite the one with history in it.
 * Rendered bare inside the Account sheet, and in a dialog by TransferSheet below.
 */
export function TransferSection({
  mode: initialMode,
  now,
  initial,
}: {
  /** Which direction the section opens on; the tabs switch it. */
  mode: 'import' | 'export';
  now: number;
  /** What is already ticked; a history screen starts with history only. */
  initial?: Parts;
}) {
  const [mode, setMode] = useState(initialMode);
  const [programs, setPrograms] = useState(initial?.programs ?? true);
  const [history, setHistory] = useState(initial?.history ?? true);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const parts: Parts = { programs, history };
  const none = !programs && !history;
  const busyNow = busy !== null;

  async function run(what: string, work: () => Promise<string | null>) {
    setError(null);
    setResult(null);
    setBusy(what);
    try {
      const message = await work();
      setResult(message ?? 'There is no copy in Google Drive for that yet.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>

        {/* U13: the screen used to offer two unlabelled arrows for this. One control
            opens the sheet; the direction is a choice you can see and change here.
            Not an accent fill — inside this sheet the fill belongs to the door. */}
        <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-line p-1">
          {(['import', 'export'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`h-11 rounded-lg text-body capitalize ${
                mode === m ? 'bg-field font-semibold text-white' : 'text-muted'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        <p className="mt-3 text-label uppercase tracking-label text-muted">What</p>
        <div className="mt-2 space-y-2">
          <Check
            on={programs}
            label="Programs"
            hint="Names, exercises, sets and the schedule"
            onChange={setPrograms}
          />
          <Check on={history} label="History" hint="Every finished session" onChange={setHistory} />
        </div>

        <p className="mt-3 text-label uppercase tracking-label text-muted">
          {mode === 'import' ? 'From' : 'To'}
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {/* U13: the accent sat on Google Drive inside an app that tells you nothing
              leaves the browser. The file is the default door and takes the fill; Drive
              is offered next to it, and the line below says what choosing it means. */}
          <button
            type="button"
            disabled={none || busyNow}
            onClick={() => {
              if (mode === 'export') void run('file', () => exportParts(parts, 'file', now));
              else fileInput.current?.click();
            }}
            className="h-12 rounded-xl bg-accent text-body font-semibold text-ink disabled:opacity-40"
          >
            {busy === 'file' ? 'Working…' : 'File'}
          </button>
          <button
            type="button"
            disabled={none || busyNow}
            onClick={() =>
              void run('drive', () =>
                mode === 'export' ? exportParts(parts, 'drive', now) : importFromDrive(parts),
              )
            }
            className="h-12 rounded-xl border border-line text-body disabled:opacity-40"
          >
            {busy === 'drive' ? 'Working…' : 'Google Drive'}
          </button>
        </div>
        <p className="mt-2 text-body text-muted">
          A file stays on this device. Google Drive is the only door that leaves the browser.
        </p>

        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void run('file', () => importParts(parts, file));
          }}
        />

        {result && (
          <p role="status" className="mt-3 rounded-xl border border-accent/50 px-3 py-2 text-body">
            {result}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-danger/50 px-3 py-2 text-body text-danger"
          >
            {error}
          </p>
        )}
    </>
  );
}

/**
 * The standalone Data sheet (History's door): same native modal pattern as the
 * Account sheet, with the transfer controls as its whole body.
 */
export function TransferSheet({
  mode,
  now,
  initial,
  onClose,
}: {
  /** Which direction the sheet opens on; the tabs switch it. */
  mode: 'import' | 'export';
  now: number;
  /** What is already ticked; a history screen starts with history only. */
  initial?: Parts;
  onClose: () => void;
}) {
  const sheet = useRef<HTMLDialogElement>(null);

  // A native modal bottom sheet: it traps focus, dims the page and gives Esc, a tap
  // outside and focus return for free. The parent unmounts it on close, so the opener
  // has to be remembered here: the browser's own restore needs the dialog to survive.
  useEffect(() => {
    const dialog = sheet.current;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog) return;
    // StrictMode runs this twice; a second showModal on an open dialog throws.
    if (!dialog.open) dialog.showModal();
    return () => opener?.focus();
  }, []);

  return (
    <dialog
      ref={sheet}
      aria-label="Data"
      // Esc and the backdrop both land here; the parent owns whether the sheet exists.
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      className="mx-auto mb-[max(1rem,env(safe-area-inset-bottom))] mt-auto w-[calc(100%-2.5rem)] max-w-md rounded-2xl border border-line bg-surface p-0 [&::backdrop]:bg-black/60"
    >
      <div className="p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-label font-semibold uppercase tracking-label">Data</h2>
          <button
            type="button"
            onClick={() => sheet.current?.close()}
            className="-my-3 flex min-h-11 min-w-11 items-center justify-center py-3 text-body text-muted"
          >
            Cancel
          </button>
        </div>

        <TransferSection mode={mode} now={now} initial={initial} />
      </div>
    </dialog>
  );
}
