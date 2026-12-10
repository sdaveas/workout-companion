import { useState } from 'react';
import { sameName } from '../../lib/identity';

/**
 * Shown whenever a save would reuse a name that is already saved. The user picks the name;
 * the program is written beside the existing one instead of replacing it.
 */
export function NameConflict({
  taken,
  existingNames,
  suggested,
  busy,
  onSave,
}: {
  taken: string;
  existingNames: readonly string[];
  suggested: string;
  busy?: boolean;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(suggested);
  const trimmed = name.trim();
  const clash = trimmed.length > 0 && existingNames.some((n) => sameName(n, trimmed));

  return (
    <section className="mt-5 card">
      <p className="text-body">
        A program called <span className="font-semibold">{taken}</span> already exists.
      </p>
      <p className="mt-1 text-body text-muted">
        Give this one another name and it is saved next to the original — nothing is overwritten.
      </p>

      <label className="mt-3 block">
        <span className="section-label">New name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={clash}
          className="field-input mt-1 h-12 w-full rounded-2xl px-3 outline-none focus:ring-2 focus:ring-accent"
        />
      </label>
      {clash && <p className="mt-2 text-body text-danger">“{trimmed}” is taken as well.</p>}

      <button
        type="button"
        disabled={!trimmed || clash || busy}
        onClick={() => onSave(trimmed)}
        className="pressable mt-3 h-12 w-full rounded-full bg-accent text-[15px] font-semibold text-ink disabled:bg-surface disabled:text-muted"
      >
        Save with this name
      </button>
    </section>
  );
}
