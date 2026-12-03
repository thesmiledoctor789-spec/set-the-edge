import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { PrefsProvider } from '@/components/prefs';
import { Shell } from '@/components/shell';
import NotFound from '@/pages/not-found';
import Leaderboard from '@/pages/leaderboard';
import CreatorPage from '@/pages/creator';
import BetPage from '@/pages/bet';
import Today from '@/pages/today';
import Methodology from '@/pages/methodology';
import Admin from '@/pages/admin';
import WeekPage from '@/pages/week';
import CreatorWorkspacePage from '@/pages/creator-workspace';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, refetchInterval: 30_000, refetchOnMount: true, retry: 1 },
  },
});

function Router() {
  return (
    <Shell>
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/" component={Leaderboard} />
          <Route path="/creators/:slug" component={CreatorPage} />
          <Route path="/weeks/:league/:season/:seasonType/:week" component={WeekPage} />
          <Route path="/bets/:id" component={BetPage} />
          <Route path="/today" component={Today} />
          <Route path="/creator" component={CreatorWorkspacePage} />
          <Route path="/methodology" component={Methodology} />
          <Route path="/admin">{() => <Admin />}</Route>
          <Route path="/admin/jobs">{() => <Admin initialTab="jobs" />}</Route>
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </Shell>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <PrefsProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </PrefsProvider>
    </QueryClientProvider>
  );
}

export default App;
