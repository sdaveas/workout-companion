import { useEffect } from 'react';
import { useHashRoute } from './hooks/useHashRoute';
import { useSync } from './hooks/useSync';
import { ActiveWorkout } from './screens/ActiveWorkout';
import { AddShared } from './screens/AddShared';
import { Coach } from './screens/Coach';
import { Credits } from './screens/Credits';
import { History } from './screens/History';
import { Home } from './screens/Home';
import { PasteProgram } from './screens/PasteProgram';
import { ProgramDetail } from './screens/ProgramDetail';
import { Programs } from './screens/Programs';
import { Summary } from './screens/Summary';
import { decodeLinkPayload } from './lib/programLink';
import { usePrograms } from './store/programsStore';
import { useSession } from './store/sessionStore';
import { ScreenHeader } from './components/ui/ScreenHeader';

const KNOWN = new Set([
  'programs',
  'add',
  'paste',
  'p',
  'coach',
  'program',
  'session',
  'summary',
  'history',
  'credits',
]);

export function App() {
  const route = useHashRoute();
  // Mounted once for the app's life: sync runs on open, on focus, on return, and when
  // a session is saved. Signed out it does nothing (C8).
  useSync();
  const load = usePrograms((s) => s.load);
  const recover = useSession((s) => s.recover);
  const restoring = useSession((s) => s.restoring);

  useEffect(() => {
    void load();
    void recover();
  }, [load, recover]);

  if (restoring) return <div className="min-h-dvh bg-ink" />;

  return (
    <div className="min-h-dvh bg-ink text-body">
      {route.name === 'programs' && <Programs />}
      {route.name === 'add' && <AddShared payload={route.param ?? ''} />}
      {route.name === 'paste' && <PasteProgram from={route.param ?? undefined} />}
      {route.name === 'p' && <PasteProgram initial={decodeLinkPayload(route.param ?? '')} />}
      {route.name === 'coach' && <Coach programId={route.param ?? undefined} />}
      {route.name === 'program' && (
        <ProgramDetail id={route.param ?? ''} startEditing={route.rest[0] === 'edit'} />
      )}
      {route.name === 'session' && <ActiveWorkout />}
      {route.name === 'summary' && <Summary />}
      {route.name === 'history' && <History />}
      {route.name === 'credits' && <Credits />}
      {(route.name === 'home' || route.name === '') && <Home />}
      {!KNOWN.has(route.name) && route.name !== 'home' && (
        <main className="mx-auto max-w-md px-5 pt-[max(1rem,env(safe-area-inset-top))]">
          <ScreenHeader back={{ to: '#/', label: 'Home', compact: true }} />
          <p className="mt-16 text-center text-muted">That page is not here.</p>
          <div className="mt-4 text-center">
            <a
              href="#/"
              className="pressable inline-flex min-h-11 items-center justify-center rounded-full px-3 text-body font-semibold underline underline-offset-4"
            >
              Back to Home
            </a>
          </div>
        </main>
      )}
    </div>
  );
}
