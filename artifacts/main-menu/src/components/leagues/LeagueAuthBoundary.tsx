import { Fragment, type ReactNode } from "react";
import { useAuth } from "@clerk/react";
import { useLocation } from "wouter";

/** Shared account boundary; existing league copy remains the default. */
export function LeagueAuthBoundary({
  children,
  title = "Sign in to My Leagues",
  description = "Keep your leagues and team preferences in your account. Your browser-local Redraft leagues remain available without signing in.",
}: { children: ReactNode; title?: string; description?: string }) {
  const { isLoaded, userId } = useAuth();
  const [location] = useLocation();
  if (!isLoaded) {
    return <p role="status" className="mx-auto max-w-5xl px-4 py-12 text-muted-foreground">Loading your account…</p>;
  }
  if (!userId) {
    return (
      <section className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-display text-3xl font-bold">{title}</h1>
        <p className="mt-4 text-muted-foreground">
          {description}
        </p>
        <a
          className="mt-6 inline-flex rounded-md bg-primary px-5 py-3 font-semibold text-primary-foreground"
          href={`/sign-in?redirect_url=${encodeURIComponent(location)}`}
        >
          Sign in to continue
        </a>
      </section>
    );
  }
  // Reset private import previews and form state when the active account changes.
  return <Fragment key={userId}>{children}</Fragment>;
}