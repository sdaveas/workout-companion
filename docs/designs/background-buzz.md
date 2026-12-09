# Buzz while the phone is in another app

**Decision (2026-12-09): not building this.** The app stays a web app — no Worker, no native
wrapper, no paid signing. The doc stays so a later session does not re-propose it. What that
costs: no buzz while another app is in front, nothing at all on the silent switch, no clock
outside the app. What is left in the app: the on-screen clock, the wake lock that keeps it
lit, and cues that resume on the next tap.

## Problem

The rest cue (`src/lib/cues.ts` → `navigator.vibrate` + WebAudio) fires from a page timer, so it
only happens while the app is on screen. Leave the app mid-rest — the exact moment the cue
matters — and nothing happens: iOS freezes the page when it is backgrounded, and Android only
throttles it (a 90 s rest may still cue there, just late). `docs/designs/workout-companion.md`
§2.14 states this as a known limit: "no background notifications, `navigator.vibrate`
unsupported in iOS Safari".

Hard platform fact, and the one that decides the whole design: **the web cannot cause a silent
background vibration.** iOS Safari has no Vibration API at all, foreground or background. The
only thing a web app can make a backgrounded phone do is raise a notification, and the phone
renders it with its own haptic and sound, per its own settings — which the app cannot force and
must not promise.

So the deliverable is narrower than "vibrate": a **rest-over notification, timed to the end of
rest**. On iOS that also means a home-screen-installed PWA (16.4+) and a permission granted
from a tap.

## Technical Plan

Someone has to hold the wall-clock time and fire it, because Web Push has no "deliver in 90 s"
option and a frozen page has no trustworthy timer.

1. **Subscribe, and keep re-upserting.** The menu toggle taps → `Notification.requestPermission()`
   → `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` where the key is a
   base64url-decoded `Uint8Array` (the usual reason `subscribe()` throws). On every launch,
   `getSubscription()` and re-POST it: the subscription lives in the browser, the toggle in
   `localStorage`, and iOS invalidates subscriptions quietly (site data cleared, unused PWA
   reclaimed). A dead endpoint behind an "on" switch is worse than an off switch.
2. **Post the rest deadline, then keep it fresh.** While resting and visible, POST
   `/push/schedule` every ~15 s with `{ seq, remainingMs, title, body }`, so the server's fire
   time is never stale by more than that. Hiding sends the same op one last time with
   `fetch(url, { body, keepalive: true })` — `keepalive`, not `sendBeacon`, because it returns a
   promise that can at least be logged when the page dies mid-request.
3. **Cancel on return and on every path that ends rest early** — skip, pause, finish, abandon,
   undo. Same transport, monotonic `seq`; the Durable Object ignores a cancel older than the
   stored op, so a late beacon cannot kill a newer schedule.
4. **Deliver from a Durable Object, one per device.** `/schedule` stores the payload and
   `setAlarm(Date.now() + remainingMs)`, rejecting `remainingMs` outside 0–600 s (the phone's
   clock is not trusted). The alarm signs a VAPID request and POSTs the encrypted payload
   (RFC 8291, aes128gcm). A 404/410 from the push service deletes the stored subscription.
   Alarm handlers retry on throw, so the DO records `firedAt` and stays idempotent.
5. **Service worker.** `push` → if a window client is **focused**, `postMessage` and do not
   notify; otherwise `event.waitUntil(showNotification(title, { body, tag: 'rest',
   data: { url } }))`. `notificationclick` focuses an open window or opens the app. `renotify`
   is a no-op on Safari, so nothing depends on it.
6. **No double cue, in either direction.** A push that fires as the user returns is suppressed
   in the SW by the focused-client check, and `ActiveWorkout`'s local `cue('end')` is skipped
   when a push was scheduled for the current rest. On return, `getNotifications({ tag: 'rest' })`
   is closed so a stale banner does not sit on the lock screen.
7. **Precision:** Durable Object alarms are second-accurate; expect the buzz within a few seconds
   of the rest ending.
8. **Privacy:** the Worker stores one push endpoint, a sequence number and a pending deadline —
   no workout history. It lives in its own Worker (`wc-push`, `push.br3.space`) so the coach
   Worker keeps its "holds no data" promise. Cross-origin from `workout.br3.space` (and
   localhost), so the Worker answers `access-control-allow-origin` for those, and bodies go out
   as `text/plain` (a CORS-safelisted type — a JSON content type would need a preflight a dying
   page cannot wait for).

## Alternatives

- **Local scheduling, no server.** Notification Triggers never shipped and is dead; `setTimeout`
  in a frozen page does nothing. Rejected on facts, not taste.
- **Keep the page alive with a silent audio loop.** Holds the page open on Android; iOS throttles
  it anyway and still has no vibrate API to call. Costs battery and an always-on media session
  to fix half the problem. Rejected.
- **`setInterval` cron on a Worker instead of an alarm.** Up to 60 s late on a 90 s rest.
  Rejected.
- **Screen Wake Lock.** Released the moment the app is backgrounded; it keeps the screen on, not
  the page running. Rejected.
- **Telegram or ntfy instead of Web Push.** No VAPID, no encryption code, no second Worker — but
  the cue arrives in another app's notification stream and needs that app installed. Rejected
  for an app that is already a PWA; it stays the fallback if iOS Web Push disappoints.
- **Capacitor / native wrapper.** Real local notifications, offline, no server, no VAPID, no
  subscription bookkeeping. Rejected *for now* — a build pipeline and store review to avoid one
  small server. Revisit if the app ever goes native.
- **Keep today's behaviour: the cue re-arms when the app comes back.** That is the bug, not a
  fix.

## Detailed Implementation

| File | Change |
|---|---|
| `worker/push.ts` | routes, `Device` Durable Object, VAPID ES256, aes128gcm, CORS |
| `worker/push.test.ts` | schedule → alarm → one POST; stale cancel ignored; 410 forgets the device |
| `worker/wrangler-push.toml` | worker `wc-push`, DO binding + migration, `push.br3.space` |
| `public/push-sw.js` | `push` + `notificationclick` handlers |
| `vite.config.ts` | `workbox.importScripts: ['push-sw.js?v=1']` — keeps `generateSW`, no strategy switch |
| `src/lib/push.ts` | `supported()`, `enable()`, `disable()`, `schedule()`, `cancel()`, launch re-upsert |
| `src/hooks/useAwayBuzz.ts` | the preference, the permission prompt, the 15 s heartbeat, visibility wiring |
| `src/screens/ActiveWorkout.tsx` | "Notify me when away" row — a notification, not a vibration |
| `docs/designs/workout-companion.md` §2.14 | the "no background notifications" limit is now demand-driven |
| `docs/spec.md` §9 | same sentence, same edit |

- VAPID pair generated once: private key is `wrangler secret put VAPID_PRIVATE`, public key is
  committed as `VITE_VAPID_PUBLIC` with a default in `src/lib/push.ts`.
- Encryption: `@block65/webcrypto-web-push` (WebCrypto-only, Worker-compatible — verify it is the
  maintained one) rather than ~150 hand-rolled lines of RFC 8291. If it is hand-rolled instead,
  the test must be the RFC 8291 Appendix A vector, not a mocked `fetch`: a wrong ciphertext is a
  silent 403 from the push service.
- Device id: `crypto.randomUUID()` in `localStorage['wc:device']`. No account, no identity.
- Rest deadline: `restStartedAt + restDurationMs` — no `restEndsAt` field exists. The trigger is
  `restStartedAt != null`, which covers both `resting` and `exercise_complete` (the
  between-exercises break is where people walk away).
- Unsupported (not installed, permission denied, iOS before 16.4): the row renders off with the
  reason instead of promising something the phone will not do — same honesty rule as
  `useWakeLock`'s `blocked` state. The row sits outside the `auto` block: manual mode has rests
  too.
- `push-sw.js` keeps its literal URL through `importScripts`, so the `?v=` has to be bumped in
  the same commit as any handler change, or installed phones keep the old one.
- Ceiling: offline at the deadline means the push is dropped (TTL 300 s). No retry queue; a stale
  buzz is worse than none.
- Both load-bearing facts checked 2026-12-09: WebKit has never shipped `navigator.vibrate` and
  formally opposes it (W3C implementation report, WebKit bug 288846 WONTFIX), and SQLite-backed
  Durable Objects are on the Workers Free plan (100k requests/day — this uses ~4 per resting
  minute). No plan change needed.
- Check: the Worker test asserts exactly one signed POST per alarm and none after a cancel; the
  app test asserts `schedule` is posted on the heartbeat and on hide while resting, and `cancel`
  on return.
