import { Fragment, type ReactNode } from "react";
import { useAuth } from "@clerk/react";
import { useLocation } from "wouter";

/** Shared account boundary; existing league copy remains the default. */
export function LeagueAuthBoundary({
  children,
  title = "Sign in to My Leagues",
  description = "Keep your leagues and team preferences in your account. Your browser-local Redraft leagues remain available without signing in.",
  preview,
}: {
  children: ReactNode;
  title?: string;
  description?: string;
  /** Optional public preview shown to signed-out visitors under the prompt. */
  preview?: ReactNode;
}) {
  const { isLoaded, userId } = useAuth();
  const [location] = useLocation();
  if (!isLoaded) {
    return <p role="status" className="mx-auto max-w-5xl px-4 py-12 text-muted-foreground">Loading your account…</p>;
  }
  if (!userId) {
    const signInHref = `/sign-in?redirect_url=${encodeURIComponent(location)}`;
    const signUpHref = `/sign-up?redirect_url=${encodeURIComponent(location)}`;
    return (
      <>
        <section className={`mx-auto max-w-xl px-4 text-center ${preview ? "pt-12 pb-8" : "py-16"}`}>
          <h1 className="font-display text-3xl font-bold">{title}</h1>
          <p className="mt-4 text-muted-foreground">
            {description}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <a
              className="inline-flex rounded-md bg-primary px-5 py-3 font-semibold text-primary-foreground"
              href={signInHref}
            >
              Sign in to continue
            </a>
            {preview ? (
              <a
                className="inline-flex rounded-md border border-border px-5 py-3 font-semibold text-foreground hover:bg-secondary/50"
                href={signUpHref}
              >
                Create a free account
              </a>
            ) : null}
          </div>
        </section>
        {preview}
      </>
    );
  }
  // Reset private import previews and form state when the active account changes.
  return <Fragment key={userId}>{children}</Fragment>;
}