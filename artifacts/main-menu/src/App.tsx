import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider, useAuth } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { Switch, Route } from "wouter";
import { createClerkAppearance, clerkLocalization } from "@workspace/brand";
import { useEffect, useRef } from "react";

import { Layout } from "./components/Layout";
import { Home } from "./pages/Home";
import { Pricing } from "./pages/Pricing";
import { Premium } from "./pages/Premium";
import { FAQ } from "./pages/FAQ";
import { AdminEmail } from "./pages/AdminEmail";
import { AdminFeedback } from "./pages/AdminFeedback";
import { AdminAnalytics } from "./pages/AdminAnalytics";
import { Account } from "./pages/Account";
import { SignInPage, SignUpPage } from "./pages/Auth";
import { Leagues } from "./pages/Leagues";
import { LeagueDetail } from "./pages/LeagueDetail";
import { AddLeague } from "./pages/AddLeague";
import { Rankings } from "./pages/Rankings";
import { TradeCalculator } from "./pages/TradeCalculator";
import { LeagueIQSample } from "./components/preview/LeagueIQSample";
import { LeagueAuthBoundary } from "./components/leagues/LeagueAuthBoundary";

const queryClient = new QueryClient();

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const clerkAppearance = createClerkAppearance({
  theme: shadcn,
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
});

function UserQueryCacheBoundary() {
  const { userId, isLoaded } = useAuth();
  const previousUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!isLoaded) return;

    if (
      previousUserId.current !== undefined &&
      previousUserId.current !== userId
    ) {
      queryClient.clear();
    }
    previousUserId.current = userId;
  }, [isLoaded, userId]);

  return null;
}

function NotFound() {
  return (
    <div className="flex h-[50vh] flex-col items-center justify-center text-center">
      <h2 className="font-display text-2xl font-bold text-foreground">Page not found</h2>
      <p className="mt-2 text-muted-foreground">The page you're looking for doesn't exist.</p>
    </div>
  );
}

function AuthenticatedLeagueDetail() {
  return (
    <LeagueAuthBoundary>
      <LeagueDetail />
    </LeagueAuthBoundary>
  );
}

function App() {
  return (
    <ClerkProvider
      publishableKey={clerkPubKey!}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      localization={clerkLocalization}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
    >
      <UserQueryCacheBoundary />
      <QueryClientProvider client={queryClient}>
        <Layout>
          <Switch>
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignUpPage} />
            <Route path="/account" component={Account} />
            <Route path="/rankings" component={Rankings} />
            <Route path="/trade-calculator" component={TradeCalculator} />
            <Route path="/leagues"><LeagueAuthBoundary preview={<LeagueIQSample />}><Leagues /></LeagueAuthBoundary></Route>
            <Route path="/leagues/add"><LeagueAuthBoundary><AddLeague /></LeagueAuthBoundary></Route>
            <Route path="/leagues/:id/power-rankings" component={AuthenticatedLeagueDetail} />
            <Route path="/leagues/:id/luck" component={AuthenticatedLeagueDetail} />
            <Route path="/leagues/:id/matchups" component={AuthenticatedLeagueDetail} />
            <Route path="/leagues/:id/rosters" component={AuthenticatedLeagueDetail} />
            <Route path="/leagues/:id/trades" component={AuthenticatedLeagueDetail} />
            <Route path="/leagues/:id/waivers" component={AuthenticatedLeagueDetail} />
            <Route path="/leagues/:id" component={AuthenticatedLeagueDetail} />
            <Route path="/" component={Home} />
            <Route path="/pricing" component={Pricing} />
            <Route path="/premium" component={Premium} />
            <Route path="/faq" component={FAQ} />
            <Route path="/admin/email" component={AdminEmail} />
            <Route path="/admin/feedback" component={AdminFeedback} />
            <Route path="/admin/analytics" component={AdminAnalytics} />
            <Route component={NotFound} />
          </Switch>
        </Layout>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

export default App;