# Sync — mission contract

## X — premise clauses

C1 sign-in · C2 cold-start session · C3 automatic pickup · C4 no overrides · C5 `/share/<hash>`
· C6 teams-ready · C7 Supabase-only + RLS · C8 optional / invisible when signed out.
(Copied from `docs/missions/sync/premise.md`.)

## Chain

| # | stage | artifact | consumer |
|---|---|---|---|
| 1 | identity | `src/lib/supabase.ts`, `src/hooks/useAuth.ts`, `src/components/ui/AccountSheet.tsx` | sync (needs a session) |
| 2 | schema | `supabase/migrations/0001_sync.sql` | sync (needs tables + policies) |
| 3 | sync | `src/lib/sync.ts` + `src/lib/sync.test.ts` | QA / UX |
| 4 | routing | `src/hooks/useHashRoute.ts`, `public/404.html`, `vite.config.ts` | release (needs the path live) |
| 5 | release | a deployed `main` | the user's two devices |

## Interfaces

**1 → 3 (identity hands the sync engine a session):**

```ts
// src/lib/supabase.ts
export const supabase: SupabaseClient | null;          // null when VITE vars are absent
export async function signInWithGoogle(): Promise<void>;  // PKCE, redirect
export async function signOut(): Promise<void>;
export function onAuth(cb: (userId: string | null) => void): () => void;
```

Rejects on: a bundle with no `VITE_SUPABASE_URL` (must stay `null`, never throw, C8).

**2 → 3 (schema hands the sync engine tables):**

```sql
programs(user_id uuid, id text, name text, data jsonb, updated_at timestamptz, pk(user_id,id))
sessions(user_id uuid, id text, started_at bigint, data jsonb, updated_at timestamptz, pk(user_id,id))
conflicts(user_id uuid, table_name text, id text, data jsonb, replaced_at timestamptz)
```

`updated_at` is written by the server on every insert/update (trigger), never by the client.
RLS on all three: `user_id = (select auth.uid())` for select/insert/update/delete.

**3 → 4 (sync hands the release a build with no new env):**
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (publishable) baked at build time; absent → C8.

## Ownership

| clause | team |
|---|---|
| C1, C2 | identity |
| C7, C8 | identity + schema (identity owns the bundle, schema owns the policies) |
| C4, C6 | schema |
| C3 | sync |
| C5 | routing |
| deployment proof | release |

## Verification

QA over every clause; UX over the flows (sign in, sync, share link, signed-out); Security over
C7 with two real accounts.

## Shared conventions

- **Clock:** the server's. Clients never send timestamps that decide a merge.
- **Identity:** Supabase `auth.users.id`; no local account table.
- **Errors:** `SyncResult.error` is a one-line string; the UI shows it in the account sheet,
  never as a blocking dialog.
- **Transport:** PostgREST via `supabase-js`; publishable key only.
- **Row content:** `data` is the existing `Program.raw` / `SessionRow` shape, unchanged.
- **Deletes do not sync.** Merge is add-or-update, as today.

## Alternatives

- *Drive sync restored* (1–2h): rejected because the cached token dies hourly and iOS cannot
  re-auth without a tap — C2 would fail by design.
- *One blob row per user*: rejected because C4 needs row-level merge; a blob is last-write-wins.
- *Realtime from day one*: rejected; C3 is satisfied on app open, and realtime adds a second
  failure mode to test.
- *A backend of our own*: rejected, C7.

## Deviations

- **Conflict rule implemented (C4):** an ordinary edit propagates — a program changed on one
  device, and nowhere else, is pulled onto the other. The base map in localStorage
  (`wc-sync-base`, `canonical(data)` of the last version this device saw on the server) is what
  decides "changed" without clocks, so a sync rewrites a row only when one side actually moved:
  an unchanged row is never re-sent, or the trigger would archive every row on every sync.
  Local wins only when the same row changed on both devices, offline: the local copy is pushed
  and the version it replaces is archived by `archive_conflict` with the server's `replaced_at`,
  so the loser stays readable. `updated_at` is never sent — the server's clock decides
  `replaced_at`, and a client cannot forge one — which is also why the last device to push,
  not the later edit, owns such a row (U4). Session rows are immutable after `finishedAt`, so
  for them the case only arises for an abandoned session resumed in two places; sessions stay
  add-only and carry no base.
- **`programs.data` is the `Program` object as-is**, not `JSON.parse(Program.raw)`. One shape
  for both tables, and a pull needs no re-parse before the row is usable. `started_at` is
  `SessionRow.startedAt`; `name` is `Program.name`.
- **Pull writes a program when this device has never seen it, or when the server changed it
  and this device did not.** When both changed, the local copy is pushed instead, so a device
  never silently discards its own edit mid-pass. First pass after this upgrade has no base:
  the server side counts as changed and "I changed" is a plain comparison against the server
  copy, so an edit made before the base existed lands once and a row nobody touched is not
  rewritten.
- **Finished-session event:** `src/storage/sessions.ts` dispatches `wc:session-saved` after
  the transaction that writes a `completed`/`abandoned` row. That file is the single place a
  session is written; `useSync` debounces it through `scheduleSync()`.
- **A pulled row is validated before it is written.** The server is a trust boundary: a row can
  come from another app version or a hand-edited table. `asProgram`/`asSession` reject anything
  without the fields the screens read, and the sync silently skips it. Found the hard way — a
  probe row written by `curl` reached IndexedDB and crashed the Home screen on the next render.
- **`/share/<payload>` on GitHub Pages answers HTTP 404** with a body that rewrites the path to
  `/#/add/<payload>`. The screen renders on a cold load (C5's user-visible half), but the status
  line says 404 to a crawler, and a chat client's unfurl may not follow the JS. The fix, if the
  preview card ever matters, is Cloudflare Pages (`_redirects`, 200 + real path) — the URL shape
  does not change.
- **Sign-in uses Google Identity Services (an ID token in this window), not the OAuth redirect.**
  On iOS an installed web app that redirects finishes the round trip in Safari, so the session
  lands in the wrong storage and the home-screen app stays signed out. GIS → `signInWithIdToken`
  keeps everything in the app's own context. The redirect path stays as the fallback for when the
  GIS script cannot load. GIS requires the origin to be in the client's *Authorised JavaScript
  origins*; a newly added origin can be rejected for a while until Google propagates it, so a
  first-day "origin is not allowed" is expected and not a code fault.

## Open

- C2's device proof (U3) belongs to the user, `pending` until they run it.
- The deployed `workout.br3.space` origin was added to the GIS client late; if the Google button
  is still refused there, give it an hour and retry — the redirect button under it still works.
