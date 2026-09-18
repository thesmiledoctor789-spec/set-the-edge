import { useCallback, useEffect } from "react";
import { useAuth, useUser } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { getAnalyticsContextHeaders, setAnalyticsTokenGetter } from "./analytics";
import type { PublicFeatureAccessMap } from "./features";

export type Plan = "free" | "premium" | "founder";

export interface Entitlements {
  authenticated: true;
  plan: Plan;
  isFounder: boolean;
  isPremium: boolean;
  premium: boolean;
  features: PublicFeatureAccessMap;
  founderGrantedAt: string | null;
  subscriptionStatus: string | null;
  subscriptionInterval: "monthly" | "annual" | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  founderDeadline: string;
  founderWindowOpen: boolean;
}

/**
 * Single source of truth for the signed-in user's plan. Hitting the endpoint
 * also upserts the user server-side; Founder eligibility is based on the
 * verified Clerk account creation time. Guests get `entitlements: null`.
 */
export function useEntitlements() {
  const { getToken, isSignedIn, isLoaded, userId } = useAuth();
  const { user } = useUser();
  const hasAuthenticatedIdentity = isLoaded && !!isSignedIn && !!userId;

  // Keep analytics attributed to the current user.
  useEffect(() => {
    if (isSignedIn) {
      setAnalyticsTokenGetter(() => getToken());
    } else if (isLoaded) {
      setAnalyticsTokenGetter(null);
    }
  }, [isSignedIn, isLoaded, getToken]);

  const query = useQuery<Entitlements>({
    queryKey: ["entitlements", userId],
    enabled: hasAuthenticatedIdentity,
    staleTime: 60_000,
    queryFn: async () => {
      const token = await getToken();
      const params = new URLSearchParams();
      const email = user?.primaryEmailAddress?.emailAddress;
      if (email) params.set("email", email);
      if (user?.firstName) params.set("firstName", user.firstName);
      if (user?.lastName) params.set("lastName", user.lastName);
      const headers: Record<string, string> = {
        ...getAnalyticsContextHeaders(),
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/me/entitlements?${params}`, {
        headers,
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load entitlements");
      return res.json();
    },
  });

  // Access is granted only by an explicit `true` in the current identity's
  // server-provided map. Unknown feature names and incomplete responses fail
  // closed.
  const hasVerifiedEntitlements =
    hasAuthenticatedIdentity &&
    !query.isLoading &&
    !query.isError &&
    query.data?.authenticated === true;
  const features = hasVerifiedEntitlements ? (query.data?.features ?? null) : null;
  const canAccess = useCallback(
    (feature: string): boolean =>
      !!features &&
      Object.prototype.hasOwnProperty.call(features, feature) &&
      features[feature as keyof PublicFeatureAccessMap] === true,
    [features],
  );

  return {
    entitlements: hasVerifiedEntitlements ? (query.data ?? null) : null,
    isLoading: !isLoaded || (hasAuthenticatedIdentity && query.isLoading),
    isSignedIn: hasAuthenticatedIdentity,
    isPremium: hasVerifiedEntitlements && query.data?.premium === true,
    isFounder: hasVerifiedEntitlements && query.data?.isFounder === true,
    features,
    canAccess,
    isError: hasAuthenticatedIdentity && query.isError,
    error: hasAuthenticatedIdentity ? (query.error ?? null) : null,
    refetch: query.refetch,
  };
}
