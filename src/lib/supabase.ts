import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The `workout` project. The publishable key is public by design, like the Drive
 * client id: it names the project, and RLS is what stops one user reading another.
 * A fork points these at its own project through the env vars.
 */
const DEFAULT_URL = 'https://oedlzfikkkznukdhchir.supabase.co';
const DEFAULT_KEY = 'sb_publishable_u7ud8evc730OCJ7CkCGLAA_FgohHMhZ';

// ponytail: env wins over the default; an empty string counts as absent, so a build
// can turn sync off without a code change. Never both empty, so this is not null in
// a real build — the null branch is for a stubbed client, and so nothing here can
// throw in a bundle that has no project.
const url = import.meta.env.VITE_SUPABASE_URL || DEFAULT_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_KEY;

/**
 * PKCE + persisted session is what makes a cold start signed in (C2): the refresh
 * token sits in local storage, and autoRefreshToken renews it without a gesture.
 * `detectSessionInUrl` is how the redirect back from Google is picked up. Creating
 * the client makes no request; a signed-out visitor stays silent (C8).
 */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: {
          flowType: 'pkce',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;

/**
 * Hands the browser to Google. No hash in the redirect: this app routes on the hash,
 * and the OAuth fragment is a token, not a route.
 */
export async function signInWithGoogle(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
}

/**
 * The Google Identity Services path: an ID token minted in this window, exchanged for
 * a Supabase session. This is the one that also works inside an installed iOS web app,
 * where a redirect would finish in Safari and leave the app signed out.
 */
export async function signInWithIdToken(credential: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: credential });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/**
 * The signed-in server id, or null. This is the whole identity the sync engine
 * needs; the account sheet reads the email off the session itself.
 */
export function onAuth(cb: (userId: string | null) => void): () => void {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    cb(session?.user.id ?? null);
  });
  return () => data.subscription.unsubscribe();
}
