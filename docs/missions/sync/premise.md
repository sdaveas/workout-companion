# Sync — optional Google sign-in

## Input

- Repo `~/Projects/stelios/workout-companion` at `6ef4969`: static Vite PWA, GitHub Pages,
  hash router (`src/hooks/useHashRoute.ts`), IndexedDB via Dexie (`src/storage/`), full-backup
  JSON (`src/lib/backup.ts`), merge-by-id (`src/storage/backup.ts`, `mergeNewest`).
- Supabase project `workout` = `oedlzfikkkznukdhchir` (`https://oedlzfikkkznukdhchir.supabase.co`),
  org `br3gan` Free plan, region Europe. Publishable key
  `sb_publishable_u7ud8evc730OCJ7CkCGLAA_FgohHMhZ`. DB password generated at creation and held
  by the user; not needed by the client.
- A working Supabase + Google reference exists in `~/Projects/stelios/investo-js`
  (`src/supabase.js`, `src/App.jsx` auth, `supabase/migrations/*.sql` RLS style).
- A Drive sync with merge tests was built and removed in this repo:
  `git show 028e0af^:src/lib/drive/sync.ts`, `src/lib/drive/sync.test.ts`.

## Output

`sync` ships when: a signed-in user logs a workout on the phone, opens the app on the Mac, and
the workout is there with nothing pressed; and a signed-out user sees exactly today's app.

## Acceptance

- **C1** When a signed-out user taps "Sign in with Google" in Settings, the app shall complete
  Google OAuth and return signed in, on desktop Chrome and in the installed iOS PWA.
- **C2** When the app is opened more than an hour after the last use, it shall still be signed in
  and shall start a sync with no user gesture.
- **C3** When a session is finished on device A, opening the app on device B shall show that
  session within one app open, with no button pressed.
- **C4** When two devices each record different sessions offline and then sync, both sessions
  shall exist on both. When the same row is edited on both, the later server-timestamped write
  shall win and the overwritten version shall be readable in `conflicts` for at least 30 days.
- **C5** `GET https://workout.br3.space/share/<hash>` shall return 200 on a cold load and on
  refresh, render the shared program without sign-in, and `#/share/<hash>` shall still work.
- **C6** A later release that adds teams shall need only new tables and policies — no rewrite of
  the sync client, no re-authoring of existing rows.
- **C7** A request made with user A's token shall never read or write user B's rows. No
  service-role key shall exist in the client bundle.
- **C8** With no account, the app shall make no network request to Supabase, show no prompt, and
  keep every current behaviour, including offline use.

## Out of scope

- Teams themselves, invitations, memberships UI, shared programs (C6 only reserves the shape).
- Realtime push between devices (C3 is satisfied on open; realtime is a later stage).
- Deletes syncing across devices, conflict UI, account deletion flow beyond a documented path.
- Migrating existing Drive backups; the manual export/import stays as-is.

## Unknowns

| # | Unknown | Cheapest experiment |
|---|---|---|
| U1 | Does the new project's Google provider work? It needs the client ID + secret in the dashboard; the secret lives in Google Cloud. | Set it up, then one real sign-in. Falls back to a fresh OAuth client. |
| U2 | Does GitHub Pages serve `/share/<hash>` with a `404.html` fallback without breaking the service worker? | `vite preview` locally, then curl the deployed path. |
| U3 | Does an installed iOS PWA keep a Supabase refresh token across a cold start (C2)? | Only on the device; user-run. `pending` until then. |
| U4 | Assumed: conflict winner = later server write. Reverses to per-field merge if C4 loses data in practice. | Two-context Playwright test. |

ASSUMED: session rows are immutable after `finishedAt`, so a session conflict is only possible
for an abandoned session resumed on two devices. Reverses to per-field merge if it happens.
