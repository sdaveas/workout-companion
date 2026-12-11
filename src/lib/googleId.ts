/**
 * Sign in with Google, in a way an installed iOS web app can actually finish.
 *
 * A redirect flow leaves the app: on iOS the browser that completes the round trip is
 * Safari, its session lands in Safari's storage, and the home-screen app stays signed
 * out. Google Identity Services answers with an ID token in the *same* window, which is
 * the one shape that survives a standalone web app — the Drive copy proved it on this
 * device (`docs/designs/google-drive-sync.md`, Phase 0).
 *
 * The ID token goes to Supabase, which turns it into a normal session with a refresh
 * token, so a cold start needs no gesture (C2).
 */

/**
 * The client the Supabase Google provider lists. It carries the `workout.br3.space`
 * JavaScript origin and the Supabase callback; the Drive client is a different one.
 */
export const GOOGLE_CLIENT_ID =
  '639110879545-c6c5nmfi8slhq4ip99rkddcqvr1dfbs6.apps.googleusercontent.com';

const GIS = 'https://accounts.google.com/gsi/client';

export interface GoogleId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    ux_mode?: 'popup' | 'redirect';
    context?: 'signin' | 'signup' | 'use';
    // GIS takes the hint top-level on initialize (no `prompt: {}` wrapper);
    // only set it when the caller already knows the account's email.
    login_hint?: string;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      width?: number;
    },
  ) => void;
  disableAutoSelect: () => void;
}

/** One declaration for both GIS surfaces; the Drive copy reads `oauth2` off this. */
declare global {
  interface Window {
    google?: {
      accounts: {
        id?: GoogleId;
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (r: { access_token?: string; error?: string }) => void;
            error_callback?: (e: { type?: string; message?: string }) => void;
          }) => { requestAccessToken: (over?: { prompt?: string }) => void };
        };
      };
    };
  }
}

let load: Promise<void> | null = null;

/** Injected on demand: a cross-origin script at boot would stall an offline start. */
export function loadGoogleId(): Promise<void> {
  load ??= new Promise<void>((resolve, reject) => {
    if (window.google?.accounts.id || window.google?.accounts.oauth2) return resolve();
    const script = document.createElement('script');
    script.src = GIS;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not reach Google. Are you offline?'));
    document.head.appendChild(script);
  });
  return load;
}

/**
 * Put Google's own button in `el` and hand the credential to `onCredential`. Its own
 * button is what makes the account picker a same-window popup; a `prompt()` one-tap is
 * silently suppressed whenever the browser feels like it.
 */
export async function renderGoogleButton(
  el: HTMLElement,
  onCredential: (credential: string) => void,
  loginHint?: string,
): Promise<void> {
  await loadGoogleId();
  const id = window.google?.accounts.id;
  if (!id) throw new Error('Google sign-in did not load.');

  id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    ux_mode: 'popup',
    context: 'signin',
    login_hint: loginHint,
    cancel_on_tap_outside: true,
    callback: (response) => {
      if (response.credential) onCredential(response.credential);
    },
  });
  // No disableAutoSelect(): it records an auto-select opt-out, and Google then
  // reverts the button to a personalized "Continue as …" returning-user chip.
  // The standard authored button below is the one we want rendered.
  // Google's iframe is 20 px wider than the width asked for, so ask for the slot
  // minus that; 400 is Google's maximum. `|| 400` covers a slot not yet laid out.
  const slot = el.clientWidth || 400;
  id.renderButton(el, {
    type: 'standard',
    // `outline`, not `filled_black`: Google paints the iframe around its button
    // white and that frame cannot be styled away, so a dark button was a dark pill
    // on a white card. The white button merges with the frame and reads as one.
    theme: 'outline',
    size: 'large',
    shape: 'rectangular',
    text: 'continue_with',
    width: Math.max(200, Math.min(400, slot - 20)),
  });
}
