# Native AI trainer — one stateless endpoint, the loop stays in the app

Status: implemented · Owner: Stelios · Revisits `coach-loop.md:180-182` · Issue #4

## Problem

The coach works, but only as a paste loop: copy the brief, open ChatGPT, paste the program,
copy the reply, paste the reply, read the diff, tap Update. Six steps. `coach-loop.md` listed
"embedded model API in the app" as the fix and rejected it on three counts — it needs a key, it
puts a network dependency into an offline-first app, and it costs money per token.

Issue #4 asks for a native assistant anyway, and adds the constraint that settles the first one:
**users do not have API keys.** So the key is ours, which means a server exists. The only
question left is how small that server can be.

Facts this design is built on:

- The app is a static PWA on GitHub Pages. No backend, no accounts, no auth (`README.md:20`).
- Programs and history live in the phone's IndexedDB (`src/storage/db.ts:20-33`).
- The coach contract already exists: `public/coach.md` asks for a fenced JSON block back, and
  `extractJsonBlocks()` (`src/lib/chatPrompt.ts:60`) already finds it.
- The apply path already exists and is already safe: `parseProgram()` → `diffPrograms()` →
  confirm card → `saveProgram()` (`src/screens/PasteProgram.tsx`).

Goal: **the same loop, minus the copy and paste, with no new place for a program to be written
from.**

## Technical Plan

Four pieces. One of them is a server, and it holds no data.

### 1. `POST /chat` — a stateless Cloudflare Worker

`worker/coach.ts`. It does five things and nothing else:

1. Rejects anything but `POST`, and any `Origin` that is not `ALLOWED_ORIGIN`.
2. Rejects a body over 32 KB or more than 40 messages (cost ceiling, not a security boundary).
3. Prefixes the request with **its own** system prompt.
4. Forwards to the provider with `stream: true` and returns the body untouched.
5. Returns CORS headers.

No storage, no logging of message text, no session state, no database. The only secret it holds
is the model key.

```ts
type Env = {
  AI_API_KEY: string;      // secret, never leaves the Worker
  AI_MODEL: string;        // e.g. "deepseek-chat"
  AI_BASE?: string;        // default https://api.deepseek.com
  ALLOWED_ORIGIN: string;  // https://workout.br3.space
  MAX_TOKENS?: string;     // default 1800
};
```

### 2. The system prompt is server-owned

The client sends only `user` and `assistant` turns. If a `system` turn arrives it is dropped.
That is the "only allowed to manage the app" limit, and it is structural rather than
instructed: the user cannot rewrite the coach's rules, and the coach's only output channel is
text.

The Worker's prompt is a trimmed variant of `public/coach.md`, not a copy of it. Two audiences,
two prompts: `coach.md` is written for a chat that must print a pasteable block; the Worker's
variant is written for one whose reply is rendered in a chat pane next to a diff card. Keeping
them in sync would be the drift bug; keeping them separate with a shared skeleton is the point.

### 3. The browser keeps the loop

New `src/lib/ai/client.ts`:

```ts
coachChat(messages: ChatTurn[], onDelta: (t: string) => void, signal: AbortSignal): Promise<string>
```

`fetch` + `ReadableStream` SSE reader, ~25 lines. Accumulates deltas for the UI and returns the
whole reply so the existing JSON extraction can run on it.

New `src/screens/Coach.tsx`, route `#/coach` (optionally `#/coach/:programId`):

- Message list, streaming into the last bubble, `AbortController` on navigation away.
- On reply complete: `extractJsonBlocks()` → `parseProgram()`. If it parses, render the diff card
  above the composer using `diffPrograms()` against the live program. Buttons: **Apply**,
  **Discard**, **Ask for changes**.
- Apply goes through `saveProgram()` and `programsStore.save()` — the same call `PasteProgram`
  makes. No second write path, no auto-apply, ever.
- Entry points: Program detail → "Ask the coach" (seeds the brief), and `CoachChat.tsx` gains an
  in-app mode next to "Open in ChatGPT", which stays for anyone who prefers it.

**One reply, one fenced block.** The bubble is plain text, so anything structured is cut out of
it first (`src/lib/ai/blocks.ts`) and handed to whatever draws it:

| Block | Body | Drawn by |
|---|---|---|
| ` ```json ` | one program | the proposal card, with art and the diff |
| ` ```options ` | array of strings | a row of buttons under the reply |

The model is told a reply ends with exactly one of them: options while it is still asking,
the program when it is done. Chips are toggleable and sent together, because "row and pulldown"
is one answer with two parts; the ticked labels are joined and sent as the next user turn, so
there is no choice id to keep in sync — and the option strings are written to stand on their
own ("Use Seated Cable Row", not "2").

This replaced a numbered list in the prose, which was the densest thing on the screen: the
coach printed each change once as a bullet and the card printed it again as a row. A reply with
no block still renders as it did, so an older Worker is not a broken app.

Generative UI — the model returning a component tree — was considered and rejected. The entire
perceived gain here was "the options are tappable", which is a fence and a button row, not a
component registry, a streaming partial renderer and a sandbox.

No session or history writes are exposed to the coach, in either direction. It reads the brief;
it proposes programs; a human clicks.

### 4. Cost is capped by the subscription, not by code

- The model is asked for in two steps: `deepseek-v4.1-flash-free` first (price zero, so it
  draws on neither the Go meter nor the budget), then the Go copy of the same model when the
  free one answers 429. Nothing has been streamed at that point, so the second try is free
  of consequence. A 400 or a 500 is *not* retried — every model would fail the same way.
- The provider is **OpenCode Go**, already paid for. Its 5-hour, weekly and monthly
  allowances are the ceiling, provided **Extra Usage stays off** in the console — with it on,
  overage silently draws from the credit balance and the cap disappears.
- The Workers **rate-limiting binding** (`[[ratelimits]]` in `wrangler.toml`): 10 requests
  per 60 s per address, checked before the body is parsed. It is approximate and counted
  per Cloudflare location, which is fine for stopping a loop and useless as a firewall.
- `MAX_TOKENS` per request, and a 32 KB body cap, both enforced in the Worker.

No counter table, no quota service. Add D1 (free: 100k writes/day) only if usage ever reaches a
second real user; KV would be the wrong primitive at 1,000 writes/day. `GET /v1/usage` on the Go
endpoint reports the meters if the app ever wants to show them.

### 5. Offline behaviour

The coach screen needs the network. Nothing else changes: the app still boots, logs sessions and
edits programs with the radio off. The existing paste loop remains the offline path, which is
also why "Open in ChatGPT" is not deleted.

## Alternatives

**OpenCode Go, direct from the Worker.** Chosen. It is OpenAI-compatible
(`https://opencode.ai/inference/go/openai/v1`), already paid for, and needs no new key purchase —
the Worker forwards the subscriber's key, identifies itself with a `user-agent`, and sends a
stable `x-opencode-session` per conversation, which is what Go asks of third-party clients.
DeepSeek V4.1 Flash there is 0-day retention.

This is correct **for one person**. Go is one allowance per subscriber, aimed at coding agents,
and its terms monitor for traffic that degrades other users. Pointing a public launch at it
spends the subscriber's 5-hour and weekly limits. When that happens, change `AI_BASE` and
`AI_MODEL`; nothing else moves.

**DeepSeek direct, prepaid.** The original plan here: cheapest per token, and the prepaid balance
is a hard spend ceiling. Lost to Go because it needs a card and a second billing relationship for
a difference of a few hundred tokens per conversation.

**Workers AI, free models.** `gpt-oss-120b`, `glm-4.7-flash` and `qwen3-30b` run on the free
10,000 neurons/day with no key at all. A real contender for a public launch; rejected for v1
because the best model there — `deepseek-v4.1-flash-1017` — requires a paid billing method anyway,
and the free models are weaker at emitting a clean JSON program.

**MCP-hosted agent.** The original instinct, and the right instinct about scope limiting, but the
wrong mechanism: MCP tools execute in the MCP process, and the workout data is in the phone's
IndexedDB. Hosting the agent means hosting a copy of the data — accounts, database, sync. That is
the cross-device sync project wearing a hat. `coach-loop.md:171-174` already rejected MCP as a
primary path for the same reason; this does not change that.

**GitHub Actions + issue comments as the chat surface.** No, per the owner: the assistant is
in-app, not in a repo.

**BYO key in the browser.** Cheapest possible, and right if this were one person. It is not: users
do not have keys, and a `VITE_*` key would ship in the bundle to every visitor. The repo already
rejected exactly this pattern for the Drive client ID (`google-drive-sync.md:60`).

**Supabase Edge Function.** Reuses an existing project and CLI, and brings auth for free later.
Rejected: the free tier pauses a project after seven days of inactivity — already recorded as a
real failure mode for this app (`sharing.md:44-46`) — and pointing a workout feature at
`investo-js`'s project couples two products' uptime and billing.

**Vercel Hobby.** No pause, but commercial use is not permitted on the free plan.

**Server-side agent with accounts, a database, and sync.** Deferred, not rejected. It buys
cross-device history and server-side memory. It also moves the workout store off the phone. Do it
when sync is the feature, not as a side effect of wanting a chat box.

**Non-streaming.** Half a day cheaper, and the difference between a 1 s and a 15 s first token on
a phone. Rejected on feel.

**A tool-calling loop in v1.** Deferred. v1 stuffs the brief into the first message, which is
enough to create a program from scratch. "Add a core day" needs to *read* the current split, so
v2 adds `list_programs` / `get_program` / `propose_program` — read and propose only, no write
tool, confirmation stays a human click.

## Detailed Implementation

### Files

| File | Change |
|---|---|
| `worker/coach.ts` | new — the endpoint |
| `worker/prompt.ts` | new — system prompt, server-owned |
| `worker/wrangler.toml` | new — route, vars, secrets declaration |
| `worker/coach.test.ts` | new — method, origin, body cap, system-turn dropped |
| `src/lib/ai/client.ts` | new — `coachChat()`, SSE reader |
| `src/lib/ai/client.test.ts` | new — delta parsing, abort, non-200 |
| `src/screens/Coach.tsx` | new — chat + diff card |
| `src/App.tsx` | add `#/coach` and `#/coach/:id` routes |
| `src/screens/ProgramDetail.tsx` | "Ask the coach" button |
| `src/components/ui/CoachChat.tsx` | in-app mode next to "Open in ChatGPT" |
| `.github/workflows/deploy.yml` | `deploy-worker` job on push to `main` |
| `docs/spec.md:11` | "Client-side only, no backend" → "client-side, plus one stateless model proxy" |

No engine changes. `WorkoutState`, `reduce.ts`, `src/storage/*` untouched.

### Environment

| Name | Where | Value |
|---|---|---|
| `AI_API_KEY` | `wrangler secret put` — pipe it in, no trailing newline | OpenCode Go personal key |
| `AI_MODEL` | `wrangler.toml` var | `deepseek-v4.1-flash` |
| `AI_BASE` | var | `https://opencode.ai/inference/go/openai/v1` |
| `ALLOWED_ORIGIN` | var | `https://workout.br3.space` |
| `MAX_TOKENS` | var | `1800` |
| `VITE_COACH_ENDPOINT` | Pages build var | `https://coach.br3.space/chat` — a public URL, safe in `VITE_*`; a key would not be |

### Deploy

```sh
cd worker
npx wrangler login                              # once, browser OAuth
python3 -c "import json,os,sys;sys.stdout.write(json.load(open(os.path.expanduser('~/.local/share/opencode/auth.json')))['opencode-go']['key'])" | npx wrangler secret put AI_API_KEY
npx wrangler deploy                             # every change
```

`routes = [{ pattern = "coach.br3.space", custom_domain = true }]` makes wrangler create the DNS
record and certificate, so there is no dashboard step and no workers.dev subdomain to register.
A secret piped in with a trailing newline is stored with it and surfaces as the provider's
`Invalid credential` — hence `sys.stdout.write`, not `print`.

### Tests and gates

- Worker unit: wrong method → 405, wrong origin → 403, 33 KB body → 413, no system turn reaches
  the provider, valid request streams.
- Client unit: SSE chunks split mid-event still reassemble; `abort()` rejects with `AbortError`;
  401 and 429 surface as readable messages, not a silent empty bubble.
- Manual: "I want a day dedicated to core" → interview → JSON block → diff card → Apply → program
  appears in Programs and in the log's program picker.
- Manual offline: radio off, coach screen says so, rest of app unaffected.

### Sequencing

1. Worker + `wrangler deploy` + `curl` with `stream: true`. Testable with no UI.
2. Client + a `Coach` screen that only chats. No diffs.
3. Diff card and Apply, reusing `PasteProgram`'s calls.
4. Entry points, `spec.md` amendment, CI job.
5. v2, only if used: read tools for "add a core day".

### Open questions

- Default model: `deepseek-chat` on price, or a stronger model for programming quality? Measurable
  in one afternoon by running the same five prompts through both.
- Should the coach see all saved programs or only the one in context? v1: one, plus the brief.
- Does the chat thread persist in IndexedDB between visits? v1: no. Add a `coachThreads` store when
  a second conversation feels worth resuming.
