import { buildBackup } from './backup';
import { loadAllSessions } from '../storage/sessions';
import { usePrograms } from '../store/programsStore';

/**
 * Browser storage belongs to an origin (scheme + host), and it does not follow a
 * site to a new domain. The old copy is still on github.io, so the only page that
 * can read it is one served from github.io.
 */
/** Where the app lives now; a plain visit to the old copy is sent here. */
export const NEW_SITE = 'https://workout.br3.space/';

/** True when this page is being served from the old github.io copy. */

export function onOldSite(): boolean {
  return location.hostname === 'sdaveas.github.io';
}

/**
 * Runs on the old origin when opened with an opener, reads everything still on
 * this origin and posts it back to the window that asked for it.
 *
 * ponytail: targetOrigin `*` because the opener's address is not readable across
 * origins; the receiving side only trusts messages from github.io.
 */
export async function handOver(): Promise<string> {
  await usePrograms.getState().load();
  const backup = buildBackup(usePrograms.getState().programs, await loadAllSessions(), Date.now());
  window.opener?.postMessage({ type: 'wc-migrate-backup', backup }, '*');
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return `Sent ${plural(backup.programs.length, 'program')} and ${plural(
    backup.sessions.length,
    'session',
  )}. You can close this window.`;
}
