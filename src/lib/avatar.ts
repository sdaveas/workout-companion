/**
 * Where a signed-in user's photo lives, best-effort. Google puts it in
 * `user_metadata` (`picture`, and/or `avatar_url`); identities carry the
 * same fields in `identity_data`. Only https URLs are used — anything else
 * (missing, non-string, http, garbage) is ignored so the caller falls back
 * to the generic icon and no request is made for a bad URL.
 */
export function avatarUrl(
  user:
    | {
        user_metadata?: Record<string, unknown>;
        identities?: Array<{ identity_data?: Record<string, unknown> | null } | null>;
      }
    | null
    | undefined,
): string | null {
  if (!user) return null;
  const sources: Array<Record<string, unknown> | null | undefined> = [
    user.user_metadata,
    ...(user.identities ?? []).map((identity) => identity?.identity_data),
  ];
  for (const source of sources) {
    for (const key of ['picture', 'avatar_url'] as const) {
      const value = source?.[key];
      if (typeof value !== 'string') continue;
      try {
        if (new URL(value).protocol === 'https:') return value;
      } catch {
        // Not a URL at all; keep looking.
      }
    }
  }
  return null;
}
