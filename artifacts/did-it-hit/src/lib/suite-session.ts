import { useQuery } from "@tanstack/react-query";

/** Whether a Set the Edge account is signed in on this browser, and whether it is the admin. */
export interface SuiteSession { enabled: boolean; signedIn: boolean; email: string | null; admin: boolean }

const SIGNED_OUT: SuiteSession = { enabled: false, signedIn: false, email: null, admin: false };
export const suiteSessionKey = ["suite-session"] as const;

export function useSuiteSession() {
  return useQuery({
    queryKey: suiteSessionKey,
    staleTime: 30_000,
    // An older API without this endpoint, or any failure, simply reads as signed out.
    queryFn: async (): Promise<SuiteSession> => {
      try {
        const res = await fetch("/api/dih/suite-session", { credentials: "include", headers: { Accept: "application/json" } });
        if (!res.ok) return SIGNED_OUT;
        const body = (await res.json()) as Partial<SuiteSession>;
        return { enabled: Boolean(body.enabled), signedIn: Boolean(body.signedIn), email: body.email ?? null, admin: Boolean(body.admin) };
      } catch {
        return SIGNED_OUT;
      }
    },
  });
}

/** The suite's sign-in page, returning to the current page afterwards. */
export function suiteSignInHref(returnTo: string = window.location.pathname + window.location.search): string {
  return `/sign-in?redirect_url=${encodeURIComponent(returnTo)}`;
}
