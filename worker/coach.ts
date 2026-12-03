import { SYSTEM_PROMPT } from './prompt';

/**
 * The coach endpoint: one stateless `POST /chat`.
 *
 * It holds no data. No storage, no session, no logs of what was said — the messages go
 * out to the provider and the reply comes back, untouched and streamed. The only secret
 * here is the model key, which is why the app has no key of its own.
 *
 * See `docs/designs/native-ai-trainer.md`.
 */
export type Env = {
  /** Secret, never leaves the Worker. */
  AI_API_KEY: string;
  AI_MODEL: string;
  /** Default https://api.deepseek.com */
  AI_BASE?: string;
  /**
   * The free copy of the model, tried first. Priced at zero, so it draws on neither the
   * plan's meter nor the budget; the paid copy is what answers once it is exhausted.
   * Unset means one model, as before.
   */
  AI_FREE_MODEL?: string;
  AI_FREE_BASE?: string;
  ALLOWED_ORIGIN: string;
  /** Default 1800. */
  MAX_TOKENS?: string;
  /**
   * Cloudflare's rate limiter, bound in `wrangler.toml`. Optional only so a test can
   * run without one; in production wrangler always provides it.
   */
  RATE?: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
};

/** A cost ceiling, not a security boundary. */
const MAX_BODY_BYTES = 32 * 1024;
const MAX_MESSAGES = 40;
const DEFAULT_BASE = 'https://api.deepseek.com';
const DEFAULT_MAX_TOKENS = 1800;
/** Identify the client, not the HTTP library. */
const CLIENT_USER_AGENT = 'wc-coach/0.1';
/**
 * Statuses that mean "this model is not available to you right now": no entitlement, no
 * allowance, or no such model. Anything else — a 400, a 500 — is the same on every model,
 * so falling through would only hide it.
 */
const UNUSABLE = new Set([401, 402, 403, 404, 429]);

interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

const cors = (env: Env, origin: string | null = null) => ({
  'access-control-allow-origin': origin && allowedOrigins(env).includes(origin)
    ? origin
    : (allowedOrigins(env)[0] ?? ''),
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-wc-session',
  'access-control-max-age': '86400',
  vary: 'origin',
});

/** Refusals say what is wrong with the request and nothing about its content. */
function refuse(env: Env, status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json', ...cors(env) },
  });
}

/** `ALLOWED_ORIGIN` may list several, comma-separated, so `npm run dev` can test too. */
const allowedOrigins = (env: Env) =>
  env.ALLOWED_ORIGIN.split(',')
    .map((value) => value.trim())
    .filter(Boolean);

/** Keeps `user` and `assistant` turns; anything else — a `system` turn above all — goes. */
function keepTurns(raw: unknown[]): Turn[] {
  const turns: Turn[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role === 'user' || role === 'assistant') && typeof content === 'string') {
      turns.push({ role, content });
    }
  }
  return turns;
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get('origin');

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors(env, origin) });
  }
  if (request.method !== 'POST') return refuse(env, 405, 'Use POST.');

  // A browser sends Origin on this cross-origin call. A missing one is curl or a
  // same-origin edge: allowed, because CORS is not an auth boundary — the key stays
  // here either way, and the sequencing in the design doc is tested with curl.
  if (origin !== null && !allowedOrigins(env).includes(origin)) {
    return refuse(env, 403, 'Not allowed from this origin.');
  }

  // Before anything is parsed or spent: one allowance per address, per minute. A chat
  // turn is one request, so this is far above normal use and far below a script.
  const address = request.headers.get('cf-connecting-ip') ?? origin ?? 'unknown';
  const allowed = await env.RATE?.limit({ key: address });
  if (allowed && !allowed.success) {
    return refuse(env, 429, 'That is a lot of messages. Give it a minute.');
  }

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) return refuse(env, 413, 'That conversation is too large.');

  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) {
    return refuse(env, 413, 'That conversation is too large.');
  }

  let payload: { messages?: unknown };
  try {
    payload = JSON.parse(body) as { messages?: unknown };
  } catch {
    return refuse(env, 400, 'Expected a JSON body.');
  }

  const raw = Array.isArray(payload?.messages) ? payload.messages : null;
  if (!raw) return refuse(env, 400, 'Expected a messages array.');
  if (raw.length > MAX_MESSAGES) return refuse(env, 413, `At most ${MAX_MESSAGES} messages.`);

  const turns = keepTurns(raw);
  if (turns.length === 0) return refuse(env, 400, 'Expected at least one message.');

  // Free first, then the paid copy. Both speak the same API, so the only difference is
  // which base and model name goes in the request.
  const steps: Array<{ base: string; model: string }> = [];
  if (env.AI_FREE_MODEL) {
    steps.push({
      base: (env.AI_FREE_BASE ?? DEFAULT_BASE).replace(/\/+$/, ''),
      model: env.AI_FREE_MODEL,
    });
  }
  steps.push({ base: (env.AI_BASE ?? DEFAULT_BASE).replace(/\/+$/, ''), model: env.AI_MODEL });

  const maxTokens = Number(env.MAX_TOKENS ?? DEFAULT_MAX_TOKENS) || DEFAULT_MAX_TOKENS;

  // OpenCode Go asks third-party clients to say who they are and to keep one session id
  // per conversation, so it can route and cache. Harmless to providers that ignore them.
  const session = request.headers.get('x-wc-session') ?? crypto.randomUUID();

  let upstream: Response | null = null;
  let used = steps[0];
  for (const [i, step] of steps.entries()) {
    used = step;
    const last = i === steps.length - 1;
    try {
      upstream = await fetch(`${step.base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.AI_API_KEY}`,
          'user-agent': CLIENT_USER_AGENT,
          'x-opencode-session': session,
        },
        body: JSON.stringify({
          model: step.model,
          // Ours first, and only ours: the client's turns cannot outrank it.
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...turns],
          stream: true,
          max_tokens: maxTokens,
        }),
      });
    } catch {
      // A dead endpoint is a reason to try the other one, not to give up on the turn.
      if (last) return refuse(env, 502, 'The coach could not be reached.');
      continue;
    }
    // Nothing has been streamed yet, so a refused model costs one request and no user.
    if (upstream.ok || last || !UNUSABLE.has(upstream.status)) break;
    await upstream.body?.cancel();
  }
  if (!upstream) return refuse(env, 502, 'The coach could not be reached.');

  // The body is the provider's, untouched: the browser reads the same SSE it would
  // have read directly. Only the CORS headers are added.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'text/event-stream',
      'cache-control': 'no-store',
      // Which copy answered. The provider labels a free reply with the paid model's id,
      // so the only honest record of what was actually spent is this.
      'x-wc-model': used.model,
      ...cors(env, origin),
    },
  });
}

export default { fetch: handle };
