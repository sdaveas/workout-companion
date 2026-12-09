import { useCallback, useEffect, useState } from 'react';
import { onAuth } from '../lib/supabase';
import { getLastSync, scheduleSync, subscribeSync, sync, type SyncState } from '../lib/sync';

/**
 * When sync runs. Every trigger is something a user already did — open the app, come
 * back to the tab, finish a set — so nothing here asks for a tap (C3) and nothing here
 * runs on its own: `sync()` is silent when signed out (C8).
 */
export function useSync(): SyncState & { syncNow: () => Promise<void> } {
  const [state, setState] = useState<SyncState>(getLastSync);

  useEffect(() => {
    setState(getLastSync());
    const off = subscribeSync(setState);

    // Mount: covers a cold start and the return from the OAuth redirect.
    void sync();

    // Signed in later (the user just tapped "Continue with Google").
    const stopAuth = onAuth((userId) => {
      if (userId) void sync();
    });

    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    const onFocus = () => void sync();
    // A finished session is already written; the debounce turns a burst of writes
    // into one pass. Same event the account sheet's "Sync now" bypasses.
    const onSaved = () => scheduleSync();
    // A definitive change — a program created, renamed, imported or deleted — starts
    // a pass at once instead of waiting out the debounce: it is the one kind of change
    // the other device is waiting for, and `sync()` already coalesces overlapping
    // passes, so a burst still costs at most one extra pass.
    const onChanged = () => void sync();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('wc:session-saved', onSaved);
    window.addEventListener('wc:data-changed', onChanged);
    return () => {
      off();
      stopAuth();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('wc:session-saved', onSaved);
      window.removeEventListener('wc:data-changed', onChanged);
    };
  }, []);

  const syncNow = useCallback(async () => {
    await sync();
  }, []);

  return { ...state, syncNow };
}
