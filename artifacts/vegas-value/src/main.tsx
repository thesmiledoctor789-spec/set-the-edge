import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider, useUser } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createClerkAppearance } from "@workspace/brand";
import {
  AnalyticsEvents,
  identify,
  initAnalytics,
  resolveAccountState,
  setAnalyticsAccountState,
  track,
  trackPageView,
  useEntitlements,
} from "@workspace/access";
import App from "./App";
import "./index.css";

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const clerkAppearance = createClerkAppearance({
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
});

const queryClient = new QueryClient();

const TOOL = "vegas-value";

/** Init analytics, resolve account state, attribute to the signed-in user. */
function AnalyticsBootstrap() {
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

createRoot(document.getElementById("root")!).render(
  <ClerkProvider
    publishableKey={clerkPubKey!}
    proxyUrl={clerkProxyUrl}
    appearance={clerkAppearance}
    signInUrl="/sign-in"
    signUpUrl="/sign-up"
  >
    <QueryClientProvider client={queryClient}>
      {/* Public tool — no auth wall. */}
      <AnalyticsBootstrap />
      <App />
    </QueryClientProvider>
  </ClerkProvider>,
);
