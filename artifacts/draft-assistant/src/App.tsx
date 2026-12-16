import { useState, useEffect, useRef } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DraftProvider } from "@/context/DraftContext";
import { ClerkProvider, useClerk } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { createClerkAppearance, clerkLocalization } from "@workspace/brand";

import { Assistant } from "@/pages/Assistant";
import { Historical } from "@/pages/Historical";
import NotFound from "@/pages/not-found";
import { BottomBar } from "@/components/layout/BottomBar";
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
} from "@workspace/access";
import { useUser } from "@clerk/react";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 4,
      retryDelay: (attempt) => Math.min(2000 * attempt, 8000),
      refetchOnWindowFocus: false,
    },
  },
});

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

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

function LegacyGlobalRedirect({ to }: { to: string }) {
  useEffect(() => {
    window.location.replace(to);
  }, [to]);
  return <div className="min-h-screen bg-background" data-testid="legacy-route-redirect" />;
}

const clerkAppearance = createClerkAppearance({
  theme: shadcn,
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "brand-clerk-card-box w-auto max-w-full",
    formFieldRow: "brand-clerk-field-row",
    main: "brand-clerk-main",
  },
});

/** Extra appearance for the SignIn/SignUp pages only: constrain the auth card
 *  to 440px. Passed per-component (Clerk merges it with the provider-level
 *  appearance); the UserProfile modal keeps its natural wide layout. */
export const authCardAppearance = createClerkAppearance({
  elements: {
    cardBox: "brand-clerk-card-box w-[440px] max-w-full",
  },
});

function getDraftId(): string {
  const params = new URLSearchParams(window.location.search);
  let id = params.get("d");
  if (!id) {
    id = crypto.randomUUID();
    params.set("d", id);
    window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
  }
  return id;
}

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

const TOOL = "best-ball";

/**
 * Initializes analytics, tracks route changes, resolves account state, and
 * attributes to the signed-in user. Must mount inside ClerkProvider.
 */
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

function AppRoutes() {
  const [, setLocation] = useLocation();
  const [draftId, setDraftId] = useState<string>(getDraftId);

  const handleNewDraft = () => {
    const newId = crypto.randomUUID();
    const params = new URLSearchParams(window.location.search);
    params.set("d", newId);
    window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
    setDraftId(newId);
  };

  const handleResumeDraft = (id: string) => {
    const params = new URLSearchParams(window.location.search);
    params.set("d", id);
    window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
    setDraftId(id);
  };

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
        <AnalyticsBootstrap />
        <DraftProvider key={draftId} draftId={draftId} onNewDraft={handleNewDraft} onResumeDraft={handleResumeDraft}>
          <TooltipProvider>
            <Switch>
              {/* Auth and account are globally owned by main-menu. Keep old
                  deep links redirecting instead of rendering an empty page. */}
              <Route path="/account" component={() => <LegacyGlobalRedirect to="/account" />} />
              <Route path="/sign-in/*?" component={() => <LegacyGlobalRedirect to="/sign-in" />} />
              <Route path="/sign-up/*?" component={() => <LegacyGlobalRedirect to="/sign-up" />} />
              {/* Tool routes are public — guests get full local functionality. */}
              <Route path="/" component={Assistant} />
              <Route path="/historical" component={Historical} />
              <Route component={NotFound} />
            </Switch>
            <Toaster />
            <BottomBar />
          </TooltipProvider>
        </DraftProvider>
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
