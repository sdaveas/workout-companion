/** Where the app lives for everyone who is not on localhost. Links are written to it. */
export const APP_URL = 'https://sdaveas.github.io/workout-companion/';

/**
 * A program carried in a link. Chat clients and browsers percent-encode the hash on
 * their own schedule, so take it either way — a bare "%" in a lift name must not throw.
 */
export function decodeLinkPayload(param: string): string {
  try {
    return decodeURIComponent(param);
  } catch {
    return param;
  }
}

/**
 * The hash of a friend's share link inside pasted text, or null. Pasting the link in
 * the app opens it there, in the app's own storage. New links put the payload in a
 * `/share/<payload>` path; the result is always the hash form the router reads.
 */
export function addLinkHash(text: string): string | null {
  const hash = text.match(/#\/(?:share|add)\/([\w-]+)/)?.[1];
  if (hash) return `#/share/${hash}`;
  const path = text.match(/\/(?:share|add)\/([\w-]+)/)?.[1];
  return path ? `#/share/${path}` : null;
}
