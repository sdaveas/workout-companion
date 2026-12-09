mission sync · step 6/6 · level 0 · round 1/2 · stage 6/8 · next: deploy, then the phone
# Teams

| team | owns | signs off | overruled by |
|---|---|---|---|
| identity | the optional Supabase client and the Google session | sign-in works, bundle stays null without env | user |
| schema | tables, triggers, RLS | the policy that makes C7 true | user |
| sync | merge, push/pull, conflict archive | C3 and C4 on two contexts | user |
| routing | `/share/<hash>` on a static host | C5 cold load | user |
| release | the deployed `main` | the URLs a phone can reach | user |
| QA | is every clause actually true | the clause table | user |
| UX | can a person finish the flows | the flow list | user |
| Security | may one user act as another | C7 by experiment | user |

# Stages

| # | stage | produces | team | verifier | check | evidence |
|---|---|---|---|---|---|---|
| 1 | identity | `src/lib/supabase.ts`, `useAuth.ts`, `AccountSheet.tsx`, `googleId.ts` | identity | sync | sign in on localhost, reload, still signed in | done — password session survives reload; GIS button renders, origin rejected until Google propagates |
| 2 | schema | `supabase/migrations/0001_sync.sql` | schema | sync | REST with two tokens: own rows visible, other's empty | applied twice to `oedlzfikkkznukdhchir`; 3 tables, RLS on, 12 policies, 4 triggers |
| 3 | sync | `src/lib/sync.ts` + tests | sync | QA | two contexts converge; conflict archived | live: pull `{pulled:1,pushed:0}` after a server edit, push `{pushed:1}` after a local edit, conflict row archived |
| 4 | routing | route + `public/404.html` | routing | release | `/share/<hash>` renders on cold load locally | renders; GH Pages returns 404 with the body (see Deviations) |
| 5 | share emit | `shareUrl`, `payloadFromUrl`, `addLinkHash` now path-first | build | QA | a new link is `…/share/<payload>?v=8` | tests 26/26 in the three touched files |
| 6 | release | deployed `main` | release | user | `curl -I` the deployed share path | pending |
| 7 | verification | clause table with evidence | QA | — | every clause except C2 | C1/C3/C4/C7/C8 exercised against the live project |
| 8 | access control | cross-account transcript | Security | — | C7 | live: A sees own row, B `[]`, anon `[]`, spoofed insert `403 42501` |

# Budgets

- 2 whole-chain rounds · 2 revision rounds per stage.
- One stage per worker turn; the dispatch names the team, the decision it owns, the artifact and
  the check.

# Reconciliation

| premise clause | built by | proven by | verdict | evidence |
|---|---|---|---|---|
| C1 | identity | QA | pass (redirect) / pending (GIS) | Google consent screen production; GIS rejects an origin for a while after it is added |
| C2 | identity | user (device) | pending | needs the iPhone: install, sign in, cold start |
| C3 | sync | QA | pass | device A pushed `proof-*`; server edit → device A `{pulled:1,pushed:0}` and the new name in IndexedDB |
| C4 | schema + sync | QA | pass | both sides edited `proof-*`: local kept, server ended `Mac wins`, loser `Edited on phone too` in `conflicts` with its own `replaced_at` |
| C5 | routing | release | partial | renders on a cold load; HTTP status is 404 on GitHub Pages |
| C6 | schema | Security | pass (comment) | the teams comment block is the whole of it, by design |
| C7 | schema | Security | pass | live REST: other user `[]`, anon `[]`, spoofed `user_id` → `403 42501` |
| C8 | identity + sync | QA | pass | signed-out sync makes zero calls (unit test); no session → `signed-out` |

# Live proofs, 2026-12-09

- **C1:** on `https://workout.br3.space`, Google's own button → account chooser →
  `br3gan187@gmail.com` → consent → the sheet shows that email and `Synced just now`. No password,
  no redirect, no Safari hand-off. The session survives a full reload of the deployed app.
- **C3:** a program saved on the deployed app landed in `programs` under that user's `user_id`
  (`workout-a`, `Workout A`).
- **C4:** server-side edit → next pass `{pulled:1, pushed:0}` and the local name changed. Both
  sides edited → `{pushed:1}`, local kept, and the replaced version sits in `conflicts`.
- **C5:** `https://workout.br3.space/share/<payload>?v=8` renders the shared-program screen on a
  cold load (Workout B, 6 exercises, "Add to my programs"). `curl -I` says 404.
- **C7:** with two throwaway users: A saw its row, B saw `[]`, anon saw `[]`, a spoofed `user_id`
  was rejected `403 42501`. Throwaway users and rows deleted afterwards.

# Morning, on the phone

1. Open `https://workout.br3.space` in Safari → Share → Add to Home Screen.
2. Open it from the home screen → Account → Continue with Google → pick the account.
   If Google's button is blank, the plain button under it does the same thing.
3. Close the app from the switcher and reopen: still signed in, no tap (that is C2).
4. Log a set on the phone, then reload on the Mac: the session should appear.
5. Airplane mode on the phone, log and finish a session; back online, open the app once.
   Nothing is lost, and the Mac sees it after its next sync.