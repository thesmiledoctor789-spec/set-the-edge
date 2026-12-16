import { useEffect, useRef } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, Router as WouterRouter, useLocation } from 'wouter';
import { ClerkProvider, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import { createClerkAppearance, clerkLocalization } from '@workspace/brand';
import {
  AnalyticsEvents,
  identify,
  initAnalytics,
  resolveAccountState,
  setAnalyticsAccountState,
  track,
  trackPageView,
  useEntitlements,
  resolveClerkNavigation,
} from '@workspace/access';
import { useUser } from '@clerk/react';
import { Layout } from '@/components/layout';
import { RegularSeason } from '@/pages/regular-season';
import { Playoffs } from '@/pages/playoffs';
import { Vegas } from '@/pages/vegas';
import { Tiers } from '@/pages/tiers';
import { PicksProvider } from '@/hooks/use-picks';

const queryClient = new QueryClient();

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

function clerkNavigate(
  to: string,
  setLocation: (path: string, options?: { replace?: boolean }) => void,
  replace = false,
) {
  const target = resolveClerkNavigation(to, window.location.origin, basePath);
  if (target.kind === "global") {
    if (replace) window.location.replace(target.destination);
    else window.location.assign(target.destination);
    return;
  }
  setLocation(target.destination, { replace });
}

const clerkAppearance = createClerkAppearance({
  theme: shadcn,
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'brand-clerk-card-box w-[440px] max-w-full',
    formFieldRow: 'brand-clerk-field-row',
    main: 'brand-clerk-main',
  },
});

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsub = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsub;
  }, [addListener, qc]);

  return null;
}

const TOOL = 'season-predictor';

function AnalyticsBootstrap() {
  const [location] = useLocation();
  const { user } = useUser();
  const { entitlements, isSignedIn, isLoading } = useEntitlements();

  const initedRef = useRef(false);
  useEffect(() => {
    if (initedRef.current) return;
    initedRef.current = true;
    initAnalytics({ tool: TOOL });
    trackPageView();
    track(AnalyticsEvents.toolViewed, { tool: TOOL });
  }, []);

  const firstLocationRef = useRef(true);
  useEffect(() => {
    if (firstLocationRef.current) {
      firstLocationRef.current = false;
      return;
    }
    trackPageView();
  }, [location]);

  useEffect(() => {
    if (isLoading) return;
    setAnalyticsAccountState(
      resolveAccountState({
        isSignedIn,
        isFounder: entitlements?.isFounder,
        isPremium: entitlements?.isPremium,
      }),
    );
  }, [isLoading, isSignedIn, entitlements?.isFounder, entitlements?.isPremium]);

  const identifiedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isSignedIn || !user?.id) return;
    if (identifiedRef.current === user.id) return;
    identifiedRef.current = user.id;
    identify(user.id);
  }, [isSignedIn, user?.id]);

  return null;
}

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

function AppRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey!}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      localization={clerkLocalization}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      routerPush={(to) => clerkNavigate(to, setLocation)}
      routerReplace={(to) => clerkNavigate(to, setLocation, true)}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        {/* Tool routes are public — guests get full local functionality. */}
        <AnalyticsBootstrap />
        <PicksProvider>
          <TooltipProvider>
            <Router />
            <Toaster />
          </TooltipProvider>
        </PicksProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <AppRoutes />
    </WouterRouter>
  );
}

export default App;
