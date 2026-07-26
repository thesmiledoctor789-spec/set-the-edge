import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, Router as WouterRouter } from 'wouter';
import { Layout } from '@/components/layout';
import { RegularSeason } from '@/pages/regular-season';
import { Playoffs } from '@/pages/playoffs';
import { Vegas } from '@/pages/vegas';
import { Tiers } from '@/pages/tiers';
import { PicksProvider } from '@/hooks/use-picks';

const queryClient = new QueryClient();

function Router() {
  return (
    <Layout>
      <Switch>
        <Route path="/" component={RegularSeason} />
        <Route path="/playoffs" component={Playoffs} />
        <Route path="/vegas" component={Vegas} />
        <Route path="/tiers" component={Tiers} />
        <Route component={NotFound} />
      </Switch>
    </Layout>
  );
}

function App() {
  return (
    <PicksProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </PicksProvider>
  );
}

export default App;
