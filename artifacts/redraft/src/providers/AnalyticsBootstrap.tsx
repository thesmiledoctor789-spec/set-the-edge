import { useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { useUser } from "@clerk/react";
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

const TOOL = "redraft";

/** True if this browser already holds guest draft work (leagues/profile). */
function hasLocalGuestWork(): boolean {
  try {
    return (
      !!localStorage.getItem("draftiqu.leagues.v2") ||
      !!localStorage.getItem("draftiqu.leagues.v1") ||
      !!localStorage.getItem("draftiqu.draftProfiles.v2") ||
      !!localStorage.getItem("draftiqu.draftProfile.v1")
    );
  } catch {
    return false;
  }
}

/**
 * Mounts inside ClerkProvider + QueryClientProvider. Initializes analytics
 * once, tracks route changes, sets account state from entitlements, and
 * attributes to the signed-in user. Renders nothing.
 */
export function AnalyticsBootstrap() {
  const [location] = useLocation();
  const { user } = useUser();
  const { entitlements, isSignedIn, isLoading } = useEntitlements();

  // Init once per app load; also fire tool_viewed once per session.
  const initedRef = useRef(false);
  useEffect(() => {
    if (initedRef.current) return;
    initedRef.current = true;
    initAnalytics({ tool: TOOL });
    trackPageView();
    track(AnalyticsEvents.toolViewed, { tool: TOOL });
  }, []);

  // Track subsequent route changes.
  const firstLocationRef = useRef(true);
  useEffect(() => {
    if (firstLocationRef.current) {
      firstLocationRef.current = false;
      return;
    }
    trackPageView();
  }, [location]);

  // Reflect resolved entitlements in analytics account state.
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

  // Attribute to the signed-in user. identify() emits
  // guest_converted_to_account once per visitor (migration touch).
  const identifiedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isSignedIn || !user?.id) return;
    if (identifiedRef.current === user.id) return;
    identifiedRef.current = user.id;
    // Reading local guest work is only for logging context; the lib handles
    // the once-per-visitor dedupe of guest_converted_to_account.
    void hasLocalGuestWork();
    identify(user.id);
  }, [isSignedIn, user?.id]);

  return null;
}
