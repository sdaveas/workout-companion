import { useState } from 'react';
import { Button } from './Button';
import { onOldSite, pullFromOldSite } from '../../lib/migrate';

/**
 * A new address starts empty because browser storage never follows a domain. The
 * old copy is still readable on github.io, so this opens it in a popup and lets
 * it hand the data over instead of making anyone export and re-import by hand.
 */
export function BringFromOldSite() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  if (onOldSite()) return null;

  return (
    <div className="mt-2">
      <Button
        variant="secondary"
        className="w-full"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setNote(null);
          void pullFromOldSite()
            .then((text) => setNote({ text, bad: false }))
            .catch((error: unknown) =>
              setNote({
                text: error instanceof Error ? error.message : 'That did not work. Try again.',
                bad: true,
              }),
            )
            .finally(() => setBusy(false));
        }}
      >
        {busy ? 'Waiting for the old page…' : 'Bring my data from the old address'}
      </Button>
      {note && (
        <p className={`mt-2 text-xs ${note.bad ? 'text-danger' : 'text-muted'}`}>{note.text}</p>
      )}
    </div>
  );
}
