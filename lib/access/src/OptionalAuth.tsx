import { type ReactNode } from "react";
import { useAuth } from "@clerk/react";

/**
 * Guest-friendly counterpart to {@link RequireAuth}. Renders children for
 * everyone — signed in or not — waiting only for Clerk to finish loading so
 * downstream `useAuth()` reads are stable. Use this to wrap tools that guests
 * are allowed to explore, pairing it with {@link useAccountGate} for soft
 * save/sign-up prompts.
 */
export function OptionalAuth({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { isLoaded } = useAuth();

  if (!isLoaded) {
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
