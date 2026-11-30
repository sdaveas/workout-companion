import { buildBackup, type Backup } from './backup';
import { importBackupFile } from './importFile';
import { loadAllSessions } from '../storage/sessions';
import { usePrograms } from '../store/programsStore';

/**
 * Browser storage belongs to an origin (scheme + host), and it does not follow a
 * site to a new domain. The old copy is still on github.io, so the only page that
 * can read it is one served from github.io — this one, kept there for the move.
 */
const OLD_SITE = 'https://sdaveas.github.io/workout-door/';
const OLD_ORIGIN = 'https://sdaveas.github.io';
/** Where the app lives now; a plain visit to the old copy is sent here. */
export const NEW_SITE = 'https://workout.br3.space/';

/** The old address answered, and it has nothing: the same "answer" as a finished move. */
export const NOTHING_TO_MOVE = 'The old address has nothing saved.';

export function onOldSite(): boolean {
  return location.hostname === 'sdaveas.github.io';
}

/**
 * The old half: runs in the popup the new site opened, reads everything still on
 * this origin and posts it back to the window that asked for it.
 *
 * ponytail: targetOrigin `*` because the opener's address is not readable across
 * origins; the opener is the page that opened us, and the receiving side only
 * trusts messages from github.io.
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

/**
 * The new half: open the old address, wait for the hand-off, merge it in. Returns
 * the same sentence a file import returns.
 */
export async function pullFromOldSite(): Promise<string> {
  const opened = window.open(OLD_SITE, 'wc-migrate', 'popup,width=520,height=640');
  if (!opened) {
    throw new Error('The browser blocked the window. Allow pop-ups for this site, then try again.');
  }

  const backup = await new Promise<Backup>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('The old address did not answer. Try again, or export a file from it.'));
    }, 90_000);
    function onMessage(event: MessageEvent) {
      if (event.origin !== OLD_ORIGIN) return;
      const data = event.data as { type?: string; backup?: Backup } | null;
      if (data?.type !== 'wc-migrate-backup' || !data.backup) return;
      cleanup();
      resolve(data.backup);
    }
    function cleanup() {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    }
    window.addEventListener('message', onMessage);
  });

  opened.close();
  if (backup.programs.length === 0 && backup.sessions.length === 0) return NOTHING_TO_MOVE;
  return importBackupFile(
    new File([JSON.stringify(backup)], 'workout-companion-backup.json', {
      type: 'application/json',
    }),
  );
}
