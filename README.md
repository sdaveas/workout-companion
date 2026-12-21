# Workout Companion

https://workout.br3.space/

Personal workout execution PWA. Import a program as JSON, run it set by set, offline.

The app used to live at `https://sdaveas.github.io/workout-companion/`. Browser storage
belongs to an origin and does not follow a domain, so the old copy keeps its own data:
Home offers **Move**, which opens that copy in a popup and lets it hand the programs and
history over. The copy is still served at `https://sdaveas.github.io/workout-door/` for
exactly that — a plain visit there redirects to the new address, and `?stay` opens it as
the app for a file export when the popup is blocked.

- `docs/spec.md` — product contract (what).
- `docs/designs/workout-companion.md` — design (how, and what was rejected).
- `src/fixtures/workout-b.json` — Workout B, the primary test fixture.

Status: six phases done — import, engine, UI, recovery, PWA, auto mode (timed sets,
one non-scrolling workout screen, a back control on every view) — plus phase 7 steps 1–2:
a program can copy itself and its recent history as one brief for a coach chat, and the
reply pastes back in through a diff before anything is applied. One page holds the next
workout, every program and the last few sessions; history and import/export sit behind it.
See `docs/phase-status.md`.

Storage: everything lives in this browser profile — IndexedDB (`workout-companion`) plus a
localStorage mirror of the active session. Your data has no server. A fresh profile starts
empty: Home sends you to Programs.

## Native AI coach

The **Coach** (`#/coach`) talks about training, reviews history, and proposes program and
schedule changes. A reply is scanned for a json program, diffed, and shown for confirmation —
nothing is saved until **Apply**, through the same write path as a pasted reply. ChatGPT and
other assistants remain available through the paste loop. Design:
`docs/designs/native-ai-trainer.md`.

The model lives behind one stateless Cloudflare Worker (`worker/coach.ts`): it holds the key,
prefixes its own system prompt (client `system` turns are dropped), enforces 32 KB / 40-message
limits, streams SSE straight back, and applies a per-address rate limit. Configure it in
`worker/wrangler.toml` and with a secret:

| Setting | Where | Purpose |
|---|---|---|
| `AI_API_KEY` | `wrangler secret put AI_API_KEY` | Provider key, never sent to the browser |
| `AI_MODEL` | `wrangler.toml` var | Paid/fallback model name |
| `AI_BASE` | `wrangler.toml` var | OpenAI-compatible provider base URL |
| `AI_FREE_MODEL`, `AI_FREE_BASE` | `wrangler.toml` vars | Optional zero-priced model tried first |
| `ALLOWED_ORIGIN` | `wrangler.toml` var | Comma-separated allowed browser origins |
| `MAX_TOKENS` | `wrangler.toml` var | Per-reply token ceiling |
| `RATE` (`[[ratelimits]]`) | `wrangler.toml` binding | Per-address request limit |
| `VITE_COACH_ENDPOINT` | Pages build var | Public Worker URL; defaults to `https://coach.br3.space/chat` |

```bash
cd worker && npx wrangler deploy
```

Moving data: **Import** / **Export** in the header. Tick programs, history, or both, then
Google Drive or a file. A copy, not a sync: nothing happens on its own, and the file is
yours to download or delete. Importing merges by id (new items added, matching ones
updated, nothing deleted) and also accepts a single program JSON. Each subset has its own
file name, so a programs-only save cannot overwrite the copy that holds history. Design,
and the reason Drive sync was dropped: `docs/designs/google-drive-sync.md`.

## Agent bridge (MCP)

Agents edit programs as files in `data/programs/<id>.json`; the app writes history to
`data/history/workout-history.json` (History → **Export**). Design and rejected
alternatives: `docs/designs/agent-bridge.md`.

```bash
npm run mcp        # stdio server; registered in ~/.config/opencode/opencode.json as "workout"
node scripts/mcp-smoke.mjs   # end-to-end check of every tool
```

Tools: `list_programs`, `get_program`, `validate_program`, `create_program`,
`update_program`, `archive_program`, `list_sessions`, `get_session`, `refresh_index`.
Validation runs the app's own importer, so the MCP cannot accept what the app rejects.

In dev, Programs shows **Sync from data/programs**: imports every file listed in
`index.json` through the same importer the builder uses (replace by id).

```bash
npm install
npm run dev        # http://localhost:5173, PWA disabled in dev
npm test           # engine + schema + storage tests
npm run typecheck
npm run build && npm run preview   # service worker, offline, installable
```

Deploy: GitHub Pages via `.github/workflows/deploy.yml` (push to `main`). One-time setup:
repo → **Settings → Pages → Source: GitHub Actions**, custom domain `workout.br3.space`.
The build is at base `/`; the app is a hash router, so no 404 fallback is needed. The old
origin carries a frozen copy, built once with `BASE=/workout-door/` and pushed to
`sdaveas/workout-door` by hand — the only page that can still read the data stored there.
