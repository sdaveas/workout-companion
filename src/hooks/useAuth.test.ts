// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The client the hook sees; null stands for a build with no project configured. */
const stub = vi.hoisted(() => ({
  client: { current: null as { auth: { getSession: () => Promise<unknown> } } | null },
  stop: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  // A getter, so useAuth sees whatever the test put in place at mount time.
  get supabase() {
    return stub.client.current;
  },
  signInWithGoogle: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
  onAuth: () => stub.stop,
}));

import { useAuth } from './useAuth';

describe('useAuth', () => {
  beforeEach(() => {
    stub.client.current = null;
    stub.stop.mockClear();
  });

  it('stays signed out and does not throw without a client', async () => {
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user).toBeNull();
    expect(stub.stop).not.toHaveBeenCalled();
  });

  it('surfaces the email of a session restored on a cold start', async () => {
    stub.client.current = {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'br3@example.com' } } } }),
      },
    };
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.email).toBe('br3@example.com');
    // No session change happened, so nothing subscribed twice or leaked.
    expect(stub.stop).not.toHaveBeenCalled();
  });
});
