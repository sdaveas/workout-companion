import { useState } from 'react';
import { Button } from './Button';
import { NOTHING_TO_MOVE, onOldSite, pullFromOldSite } from '../../lib/migrate';
import { usePrograms } from '../../store/programsStore';

const SEEN = 'wc-moved';

function alreadyAsked(): boolean {
  try {
    return localStorage.getItem(SEEN) === '1';
  } catch {
    return false;
  }
}

function remember(): void {
  try {
    localStorage.setItem(SEEN, '1');
  } catch {
    // private mode: the banner shows again next time, no harm
  }
}

/**
 * The new address cannot see the old one's storage, so this cannot check first: the
 * banner stays until the move is answered. Moving is one click, no popup, no file.
 */
export function MoveBanner() {
  const programs = usePrograms((s) => s.programs);
  const [phase, setPhase] = useState<'idle' | 'busy' | 'empty' | 'error'>('idle');
  const [note, setNote] = useState('');
  if (onOldSite() || programs.length > 0 || alreadyAsked()) return null;

  function move() {
    setPhase('busy');
    setNote('');
    void pullFromOldSite()
      .then((message) => {
        // "nothing saved" is an answer, not a failure: say it, then step aside.
        if (message === NOTHING_TO_MOVE) setPhase('empty');
        else remember();
      })
      .catch((error: unknown) => {
        setPhase('error');
        setNote(error instanceof Error ? error.message : 'That did not work. Try again.');
      });
  }

  return (
    <div className="mt-3 rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3">
      <p className="text-body">Your workouts have moved to workout.br3.space.</p>
      <p className="mt-1 text-body text-muted">
        They are still saved under the old address. Tap Move to bring them here.
      </p>
      {note && <p className="mt-2 text-body text-danger">{note}</p>}
      {phase === 'empty' ? (
        <>
          <p className="mt-2 text-body text-muted">The old address has nothing saved.</p>
          <Button
            variant="secondary"
            className="mt-3 w-full"
            onClick={() => {
              remember();
              setPhase('idle');
            }}
          >
            Start fresh
          </Button>
        </>
      ) : (
        // Outlined: the tint marks the banner, and Home's one fill belongs to its own CTA.
        <Button
          variant="secondary"
          className="mt-3 w-full"
          disabled={phase === 'busy'}
          onClick={move}
        >
          {phase === 'busy' ? 'Moving…' : phase === 'error' ? 'Try again' : 'Move'}
        </Button>
      )}
    </div>
  );
}
