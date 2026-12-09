import { useCallback, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { onAuth, signInWithGoogle, signOut as endSession, supabase } from '../lib/supabase';

interface Auth {
  /** The signed-in user, or null. Signed out is the normal state (C8). */
  user: User | null;
  /** True until the first local read finishes, so the sheet does not flash "Sign in". */
  loading: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

/**
 * Where a session becomes a person. `getSession` reads local storage: on a cold start
 * it hands back the persisted session (refreshing the token only if it expired), so
 * being signed in needs no tap (C2). Every later auth event re-reads it, because the
 * event carries the id but the sheet wants the email.
 */
export function useAuth(): Auth {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // A bundle with no client (a stubbed one) is simply signed out: never throws.
    const client = supabase;
    if (!client) {
      setLoading(false);
      return;
    }

    let live = true;
    const read = () => {
      const settle = (next: User | null) => {
        if (!live) return;
        setUser(next);
        setLoading(false);
      };
      client.auth.getSession().then(
        ({ data }) => settle(data.session?.user ?? null),
        () => settle(null),
      );
    };

    read();
    // Deferred: the auth callback holds the client's lock, and a second auth call
    // from inside it can wait on itself.
    const off = onAuth(() => {
      setTimeout(read, 0);
    });
    return () => {
      live = false;
      off();
    };
  }, []);

  const signIn = useCallback(() => signInWithGoogle(), []);
  const signOut = useCallback(async () => {
    await endSession();
    setUser(null);
  }, []);

  return { user, loading, signIn, signOut };
}
