import { useEffect, type ReactNode } from "react";
import { useAuth } from "@clerk/react";
import { URLS } from "./constants";

/**
 * Gates an entire tool behind authentication. Guests are redirected to the
 * shared sign-up page with a return-to URL so they land back where they were.
 */
export function RequireAuth({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { isLoaded, isSignedIn } = useAuth();

  useEffect(() => {
    if (isLoaded && !isSignedIn) {
      const returnTo = window.location.href;
      window.location.href = `${URLS.signUp}?redirect_url=${encodeURIComponent(returnTo)}`;
    }
  }, [isLoaded, isSignedIn]);

  if (!isLoaded || !isSignedIn) {
    return (
      <>
        {fallback ?? (
          <div className="min-h-screen bg-background flex items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        )}
      </>
    );
  }

  return <>{children}</>;
}
