import { useEffect } from "react";
import { track, AnalyticsEvents } from "./analytics";
import { FOUNDER_DEADLINE, founderWindowOpen, URLS } from "./constants";

/**
 * Soft, value-oriented sign-up prompt. Unlike {@link RequireAuth}, this never
 * redirects guests away — it invites them to create an account to save their
 * work, and lets them keep going as a guest.
 *
 * Fires `signup_prompt_shown` on open and `signup_started` when the visitor
 * clicks "Create Free Account".
 */
export function SignupPromptModal({
  open,
  onClose,
  reason,
}: {
  open: boolean;
  onClose: () => void;
  /** Machine-readable reason this gate opened (for analytics + dedupe). */
  reason: string;
}) {
  useEffect(() => {
    if (open) track(AnalyticsEvents.signupPromptShown, { reason });
  }, [open, reason]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const returnTo = typeof window !== "undefined" ? window.location.href : URLS.home;
  const signUpHref = `${URLS.signUp}?redirect_url=${encodeURIComponent(returnTo)}`;
  const showFounder = founderWindowOpen();
  const deadlineLabel = FOUNDER_DEADLINE.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
  });

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Save your DraftIQu setup"
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-border/60 bg-background p-6 shadow-2xl">
        <h2 className="font-display text-xl font-extrabold text-foreground">
          Save your DraftIQu setup
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Create a free account to save your league, rankings, and draft profile so you can
          come back later.
        </p>
        {showFounder && (
          <p className="mt-3 rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium text-primary">
            Create your account before {deadlineLabel} at 12:00 PM ET and receive Founder
            status with lifetime Premium access.
          </p>
        )}
        <div className="mt-6 flex flex-col gap-2">
          <a
            href={signUpHref}
            onClick={() => track(AnalyticsEvents.signupStarted, { reason })}
            className="w-full rounded-lg bg-primary px-4 py-2.5 text-center text-sm font-bold text-background transition-colors hover:bg-primary/90"
          >
            Create Free Account
          </a>
          <button
            onClick={onClose}
            className="w-full rounded-lg border border-border/60 px-4 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/40 hover:text-foreground"
          >
            Continue as Guest
          </button>
        </div>
      </div>
    </div>
  );
}
