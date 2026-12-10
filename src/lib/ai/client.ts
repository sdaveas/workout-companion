/**
 * The browser half of the coach: one POST, read the stream, hand each delta to the UI,
 * return the whole reply so the existing json extraction can run on it.
 *
 * The reply is server-sent events (`worker/coach.ts` passes the provider's stream
 * straight through). The network splits those wherever it likes, so the reader buffers
 * by line and reassembles.
 */

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * The Worker from `worker/coach.ts`. A public URL, so it is safe in a `VITE_*` var —
 * a provider key would not be. `.env` overrides it; the fallback is the shipped host.
 */
export const COACH_ENDPOINT: string =
  import.meta.env.VITE_COACH_ENDPOINT ?? 'https://coach.br3.space/chat';

/** One conversation per page load, so the provider can cache the prompt across turns. */
// crypto.randomUUID is secure-context only: on a plain-http origin (a LAN dev preview)
// it is undefined, and calling it at module scope blank-screens the whole app. This id
// only scopes prompt caching per load, so a timestamp+random fallback is fine there.
const SESSION =
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** 401 and 429 used to be a silent empty bubble; now they are a sentence. */
function failure(status: number, body: string): string {
  const snippet = body.replace(/\s+/g, ' ').trim().slice(0, 160);
  // A 429 means two very different things: our own rate limit, which a minute fixes,
  // and a spent allowance (a budget, or the plan's monthly meter), which a minute does
  // not. The app would otherwise tell the user to wait for a month.
  const spent = status === 429 && /budget|quota|allowance|usage limit/i.test(snippet);
  const what =
    status === 401 || status === 403
      ? 'The coach is not open to this app'
      : spent
        ? 'The coach has used up its allowance for now'
        : status === 429
          ? 'Too many messages — wait a minute'
        : status >= 500
          ? 'The coach is having trouble'
          : 'The coach refused that message';
  return `${what} (HTTP ${status}).${snippet ? ` ${snippet}` : ''}`;
}

/** One `data:` line, which is one delta. Anything else in the stream is ignored. */
function readLine(raw: string, onDelta: (text: string) => void): string {
  const line = raw.replace(/\r$/, '');
  if (!line.startsWith('data:')) return '';
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') return '';
  let event: unknown;
  try {
    event = JSON.parse(data);
  } catch {
    return '';
  }
  const delta = (event as { choices?: { delta?: { content?: unknown } }[] })?.choices?.[0]?.delta
    ?.content;
  if (typeof delta !== 'string' || !delta) return '';
  onDelta(delta);
  return delta;
}

export async function coachChat(
  messages: ChatTurn[],
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(COACH_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-wc-session': SESSION },
    body: JSON.stringify({ messages }),
    signal,
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(failure(response.status, body));
  }
  if (!response.body) throw new Error('The coach sent nothing back. Try again.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reply = '';

  const take = (line: string) => {
    reply += readLine(line, onDelta);
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      take(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) take(buffer);

  return reply;
}
