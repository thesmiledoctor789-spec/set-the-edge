import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Board from '@/pages/board';
import GamePage from '@/pages/game';
import RecordPage from '@/pages/record';
import PropsPage from '@/pages/props';
import About from '@/pages/about';
import PlayersPage from '@/pages/players';
import PlayerPage from '@/pages/player';
import { Shell } from '@/components/shell';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false } } });

function Router() {
  return (
    <Shell>
      <ScrollMemory />
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/">{() => <Board key="games" />}</Route>
          <Route path="/last-week">{() => <Board key="last-week" lastWeek />}</Route>
          <Route path="/game/:id" component={GamePage} />
          <Route path="/props" component={PropsPage} />
          <Route path="/players" component={PlayersPage} />
          <Route path="/player/:id" component={PlayerPage} />
          <Route path="/record" component={RecordPage} />
          <Route path="/about" component={About} />
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </Shell>
  );
}

/**
 * Each page keeps its own scroll position. Without this the window keeps whatever position the
 * last page was at, so coming back to Games after scrolling Props lands in the wrong place.
 * A page seen for the first time opens at the top.
 */
const scrollMemory = new Map<string, number>();
function ScrollMemory() {
  const [location] = useLocation();
  const current = useRef(location);
  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const save = () => scrollMemory.set(current.current, window.scrollY);
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, []);
  useLayoutEffect(() => {
    current.current = location;
    const target = scrollMemory.get(location) ?? 0;
    let frame = 0, tries = 0;
    const stop = () => cancelAnimationFrame(frame);
    const go = () => {
      window.scrollTo(0, target);
      // The page may still be filling in; keep trying for about a second until it is tall enough.
      if (Math.abs(window.scrollY - target) > 2 && tries++ < 60) frame = requestAnimationFrame(go);
    };
    go();
    // A touch or wheel means the reader has taken over.
    window.addEventListener('wheel', stop, { passive: true, once: true });
    window.addEventListener('touchstart', stop, { passive: true, once: true });
    return () => { stop(); window.removeEventListener('wheel', stop); window.removeEventListener('touchstart', stop); };
  }, [location]);
  return null;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  useEffect(() => {
    // Aggregate request count only: no cookies, storage, identifiers or referrer.
    void fetch(`${import.meta.env.BASE_URL}view.gif?page=${encodeURIComponent(location)}`,
      { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' }).catch(() => {});
  }, [location]);
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
