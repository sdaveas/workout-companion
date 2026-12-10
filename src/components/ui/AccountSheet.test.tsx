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
  renderGoogleButton: vi.fn(async () => {
    throw new Error('no gsi');
  }),
}));

vi.mock('../../lib/supabase', () => ({ signInWithIdToken: vi.fn() }));

const dialog = () => document.querySelector('dialog') as HTMLDialogElement;

describe('AccountSheet', () => {
  beforeEach(() => {
    h.auth.user = null;
  });

  it('closes itself once a sign-in from the sheet lands', () => {
    const onClose = vi.fn();
    const { rerender } = render(<AccountSheet onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: /continue with google/i }));
    expect(dialog().open).toBe(true);

    // The auth listener reports the new user a beat later.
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
