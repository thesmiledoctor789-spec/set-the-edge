import { type ReactNode, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Board from '@/pages/board';
import GamePage from '@/pages/game';
import RecordPage from '@/pages/record';
import PropsPage from '@/pages/props';
import About from '@/pages/about';
import { Shell } from '@/components/shell';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false } } });

function Router() {
  return (
    <Shell>
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/">{() => <Board key="games" />}</Route>
          <Route path="/last-week">{() => <Board key="last-week" lastWeek />}</Route>
          <Route path="/game/:id" component={GamePage} />
          <Route path="/props" component={PropsPage} />
          <Route path="/record" component={RecordPage} />
          <Route path="/about" component={About} />
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </Shell>
  );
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
