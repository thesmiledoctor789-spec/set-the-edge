import { useEffect } from "react";
import { useAuth, useUser } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { getAnalyticsContextHeaders, setAnalyticsTokenGetter } from "./analytics";

export type Plan = "free" | "premium" | "founder";

export interface Entitlements {
  plan: Plan;
  isFounder: boolean;
  isPremium: boolean;
  founderGrantedAt: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  founderDeadline: string;
  founderWindowOpen: boolean;
}

/**
 * Single source of truth for the signed-in user's plan. Hitting the endpoint
 * also upserts the user server-side, which grants Founder status while the
 * founder window is open. Guests get `entitlements: null`.
 */
export function useEntitlements() {
  const { getToken, isSignedIn, isLoaded, userId } = useAuth();
  const { user } = useUser();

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
    enabled: !!isSignedIn,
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

  return {
    entitlements: isSignedIn ? (query.data ?? null) : null,
    isLoading: !isLoaded || (!!isSignedIn && query.isLoading),
    isSignedIn: !!isSignedIn,
    isPremium: !!query.data?.isPremium,
    isFounder: !!query.data?.isFounder,
    refetch: query.refetch,
  };
}
