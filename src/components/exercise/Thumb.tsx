import { figureSlug } from '../../data/exerciseFigures';
import { ExerciseMotion } from './ExerciseMotion';

/** The drawing, or a neutral bar when nothing honest can be drawn for that name. */
export function Thumb({ name }: { name: string }) {
  const slug = figureSlug(name);
  if (slug) return <ExerciseMotion slug={slug} className="h-16 w-16 shrink-0" />;
  return (
    <div
      aria-hidden
      className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-line bg-ink text-muted"
    >
      <svg viewBox="0 0 64 64" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="4">
        <path d="M8 32h48M14 24v16M50 24v16M22 28v8M42 28v8" strokeLinecap="round" />
      </svg>
    </div>
  );
}
