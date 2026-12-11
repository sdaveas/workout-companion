import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useSync } from '../../hooks/useSync';
import { renderGoogleButton } from '../../lib/googleId';
import { signInWithIdToken } from '../../lib/supabase';
import { formatAgo } from '../../lib/format';
import { TransferSection } from './TransferSheet';

/**
 * Who you are and where your data lives, in one sheet: sign-in is a door you may
 * ignore. Nothing here asks on its own — the sheet only exists because you opened
 * it, and a signed-out app never talks to the server (C8).
 */
export function AccountSheet({ onClose, now = Date.now() }: { onClose: () => void; now?: number }) {
  const { user, loading, signIn, signOut } = useAuth();
  // The sheet subscribes to the same engine the app mounts; opening it costs one
  // debounced pass at worst, and its state is the module's single copy.
  const { status: syncStatus, lastSyncedAt, error: syncError, syncNow } = useSync();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Tri-state, not a boolean: the slot must not show a control it is about to
  // replace. Nothing is drawn while Google's button is on its way, so there is
  // nothing to flash and nothing to un-draw.
  const [gsi, setGsi] = useState<'pending' | 'ready' | 'failed'>('pending');
  const sheet = useRef<HTMLDialogElement>(null);
  const googleButton = useRef<HTMLDivElement>(null);
  /** Set when a sign-in starts here, so a session resolving is not mistaken for one. */
  const signInPending = useRef(false);

  const syncLabel =
    syncStatus === 'syncing'
      ? 'Syncing…'
      : syncStatus === 'offline'
        ? 'Offline'
        : syncStatus === 'failed'
          ? `Sync failed: ${syncError ?? 'unknown error'}`
          : lastSyncedAt !== null
            ? `Synced ${formatAgo(lastSyncedAt, Date.now())}`
            : 'Not synced yet';

  // Same native modal as the other sheets; the parent unmounts it on close, so the
  // opener is remembered here and focused on the way out.
  useEffect(() => {
    const dialog = sheet.current;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog) return;
    // StrictMode runs this twice; a second showModal on an open dialog throws.
    if (!dialog.open) dialog.showModal();
    // showModal leaves focus on Close (the first focusable), drawing the accent
    // ring there; move it to the sheet's primary control, dialog as fallback.
    (dialog.querySelector<HTMLElement>('[data-primary]') ?? dialog).focus();
    return () => opener?.focus();
  }, []);

  // At mount the auth read is usually still pending, so no primary control exists
  // yet and focus fell back to the dialog; move it once the real view renders.
  useEffect(() => {
    if (loading) return;
    const primary =
      sheet.current?.querySelector<HTMLElement>('[data-primary]') ?? sheet.current;
    primary?.focus();
  }, [loading]);

  // Focus follows the slot: the fallback or Google's own button, whichever landed.
  useEffect(() => {
    if (gsi !== 'ready') return;
    googleButton.current?.querySelector<HTMLElement>('[role=button], iframe')?.focus();
  }, [gsi]);

  // Google's own button, because its account picker is a popup in this window — the
  // only sign-in shape an installed iOS web app can finish. If the script cannot load
  // (offline, blocked), the plain button below falls back to the redirect flow.
  useEffect(() => {
    if (loading || user) return;
    const el = googleButton.current;
    if (!el) return;
    let live = true;
    void renderGoogleButton(el, (credential) => {
      void run('in', () => signInWithIdToken(credential));
    })
      .then(() => {
        if (live) setGsi('ready');
      })
      .catch(() => {
        if (live) setGsi('failed');
      });
    return () => {
      live = false;
    };
  }, [loading, user]);

  async function run(what: string, work: () => Promise<void>) {
    setError(null);
    setBusy(what);
    if (what === 'in') signInPending.current = true;
    try {
      await work();
    } catch (err) {
      if (what === 'in') signInPending.current = false;
      // A one-line message in the sheet, never a blocking dialog.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  // Signing in from this sheet ends the errand: close it once the session lands.
  // signInPending keeps a cold-start session that resolves while the sheet is open
  // from closing it out from under the reader.
  useEffect(() => {
    if (!user || !signInPending.current) return;
    signInPending.current = false;
    sheet.current?.close();
  }, [user]);

  return (
    <dialog
      ref={sheet}
      aria-label="Account"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      className="mx-auto mb-[max(1rem,env(safe-area-inset-bottom))] mt-auto w-[calc(100%-2.5rem)] max-w-md rounded-2xl border border-line bg-surface p-0 [&::backdrop]:bg-black/60"
    >
      {/* No aria-busy on the container: it would tell AT to hold the live status below
          until the busy state clears, which is exactly when its text empties again. */}
      <div className="p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-label font-semibold uppercase tracking-label">Account</h2>
          <button
            type="button"
            onClick={() => sheet.current?.close()}
            className="-my-3 flex min-h-11 min-w-11 items-center justify-center py-3 text-body text-muted"
          >
            Close
          </button>
        </div>

        {/* Busy changes a disabled button's label, which nobody hears; say it here. */}
        <p className="sr-only" role="status">
          {busy === 'in' ? 'Signing in…' : busy === 'out' ? 'Signing out…' : ''}
        </p>

        {loading ? (
          <p className="mt-3 flex h-12 items-center text-body text-muted">Checking…</p>
        ) : user ? (
          <>
            <div className="mt-3 flex h-14 items-center rounded-xl border border-line px-4">
              <span className="truncate text-body">{user.email ?? 'Signed in'}</span>
            </div>
            {/* Stage 3: the sync engine's own state, and one way to force a pass. */}
            <div className="mt-2 flex h-14 items-center justify-between gap-3 rounded-xl border border-line px-4">
              <span
                title={syncError ?? undefined}
                className={`truncate text-body ${syncStatus === 'failed' ? 'text-danger' : 'text-muted'}`}
              >
                {syncLabel}
              </span>
              <button
                type="button"
                disabled={syncStatus === 'syncing'}
                onClick={() => void syncNow()}
                className="-my-3 flex min-h-11 min-w-11 shrink-0 items-center justify-center px-2 py-3 text-body text-accent disabled:opacity-40"
              >
                Sync now
              </button>
            </div>
            <button
              type="button"
              data-primary=""
              disabled={busy !== null}
              onClick={() => void run('out', signOut)}
              className="mt-3 h-12 w-full rounded-xl border border-line text-body disabled:opacity-40"
            >
              {busy === 'out' ? 'Signing out…' : 'Sign out'}
            </button>
          </>
        ) : (
          <>
            <p className="mt-3 text-body">
              Sign in to sync your programs and workout history across devices.
            </p>
            {/* Google's own button renders inside an iframe that can come back blank when the
                origin is not yet allowed, and a blank iframe is a dead end with no message.
                So the slot draws nothing until Google answers: nothing flashes away, and the
                quiet line under it is always a second way in, whatever the iframe does. */}
            <div className="mt-3 grid h-12">
              {/* Size only the iframe. Google wraps it in `<div><div/><iframe/>`, so a
                  `div > div` height rule made that empty spacer full height and pushed
                  the iframe out of this slot — the button was there, unpainted. */}
              <div
                ref={googleButton}
                aria-hidden={gsi !== 'ready'}
                className={`col-start-1 row-start-1 block h-12 w-full [&_iframe]:block [&_iframe]:h-12 [&_iframe]:w-full [&_iframe]:border-0 ${gsi === 'ready' ? '' : 'invisible'}`}
              />
              {/* Only when Google's script never arrived: offline or blocked. */}
              {gsi === 'failed' && (
                <button
                  type="button"
                  data-primary=""
                  disabled={busy !== null}
                  onClick={() => void run('in', signIn)}
                  className="col-start-1 row-start-1 h-12 w-full rounded-xl bg-accent text-body font-semibold text-ink disabled:opacity-40"
                >
                  {busy === 'in' ? 'Opening Google…' : 'Continue with Google'}
                </button>
              )}
            </div>
            {/* Reserved at the same height either way, so the sheet does not jump when the
                iframe resolves; the hit area is 44 tall, the words stay quiet. */}
            <div className="mt-1 flex min-h-11 items-center justify-center">
              {gsi !== 'failed' && (
                <button
                  type="button"
                  data-primary={gsi === 'pending' ? '' : undefined}
                  disabled={busy !== null}
                  onClick={() => void run('in', signIn)}
                  className="inline-flex min-h-11 items-center justify-center px-3 text-body text-muted underline underline-offset-2 disabled:opacity-40"
                >
                  {busy === 'in' ? 'Opening…' : 'Sign in another way'}
                </button>
              )}
            </div>
            <p className="mt-1 text-body text-muted">
              Sync is optional. Nothing leaves this device until you sign in.
            </p>
          </>
        )}

        {/* Moving data lives here too: one door for account, sync and files. */}
        <h3 className="mt-5 text-label font-semibold uppercase tracking-label">Data</h3>
        <div className="mt-3">
          <TransferSection mode="import" now={now} />
        </div>

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-danger/50 px-3 py-2 text-body text-danger"
          >
            {error}
          </p>
        )}
      </div>
    </dialog>
  );
}
