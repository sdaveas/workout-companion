// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccountSheet } from './AccountSheet';

// jsdom has the element but not the modal methods; the sheet's own effect calls them.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(cleanup);

const h = vi.hoisted(() => ({
  auth: { user: null as null | { email: string } },
  signIn: vi.fn(async () => {}),
  // 'throw' keeps the fallback door below; 'capture' stands in for the GIS popup.
  gsi: { mode: 'throw' as 'throw' | 'capture', credential: null as null | ((c: string) => void) },
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: h.auth.user,
    loading: false,
    signIn: h.signIn,
    signOut: vi.fn(async () => {}),
  }),
}));

vi.mock('../../hooks/useSync', () => ({
  useSync: () => ({ status: 'idle', lastSyncedAt: null, error: null, syncNow: vi.fn() }),
}));

// No Google script in jsdom: the fallback button is the door this test walks through.
vi.mock('../../lib/googleId', () => ({
  renderGoogleButton: vi.fn(async (_el: unknown, onCredential: (c: string) => void) => {
    if (h.gsi.mode === 'capture') {
      h.gsi.credential = onCredential;
      return;
    }
    throw new Error('no gsi');
  }),
}));

vi.mock('../../lib/supabase', () => ({ signInWithIdToken: vi.fn() }));

const dialog = () => document.querySelector('dialog') as HTMLDialogElement;

describe('AccountSheet', () => {
  beforeEach(() => {
    h.auth.user = null;
    h.gsi.mode = 'throw';
    h.gsi.credential = null;
  });

  it('closes itself once a sign-in from the sheet lands', async () => {
    const onClose = vi.fn();
    const { rerender } = render(<AccountSheet onClose={onClose} />);

    // The fallback only appears once Google's script is known to have failed, so the
    // slot is empty for a beat first — no control that is about to be replaced.
    const fallback = await screen.findByRole('button', { name: /continue with google/i });

    // Focus lands on the primary control, not on Close.
    expect(document.activeElement).toBe(fallback);

    fireEvent.click(fallback);
    expect(dialog().open).toBe(true);

    // The auth listener reports the new user a beat later.
    h.auth.user = { email: 'lifter@example.com' };
    rerender(<AccountSheet onClose={onClose} />);

    expect(dialog().open).toBe(false);
    expect(onClose).toHaveBeenCalled();
  });

  it('closes itself once a Google-button sign-in from the sheet lands', async () => {
    h.gsi.mode = 'capture';
    const onClose = vi.fn();
    const { rerender } = render(<AccountSheet onClose={onClose} />);

    await vi.waitFor(() => expect(h.gsi.credential).not.toBeNull());
    // The popup returns a credential in this window; the sheet's run('in') marks
    // the sign-in as its own, so the arriving session closes it like the fallback.
    h.gsi.credential!('id-token');
    expect(dialog().open).toBe(true);

    h.auth.user = { email: 'lifter@example.com' };
    rerender(<AccountSheet onClose={onClose} />);

    expect(dialog().open).toBe(false);
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open when a cold-start session resolves, because that was not a sign-in', () => {
    h.auth.user = { email: 'lifter@example.com' };
    render(<AccountSheet onClose={vi.fn()} />);
    expect(dialog().open).toBe(true);
  });
});
