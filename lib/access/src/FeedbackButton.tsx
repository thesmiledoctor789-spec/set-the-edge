import { useEffect, useRef, useState } from "react";
import { useAuth, useUser } from "@clerk/react";
import { AnalyticsEvents, track } from "./analytics";
import { APP_VERSION } from "./constants";

const CATEGORIES = [
  { value: "general", label: "General Feedback" },
  { value: "bug", label: "Bug Report" },
  { value: "suggestion", label: "Suggestion" },
  { value: "feature", label: "Feature Request" },
] as const;

type Category = (typeof CATEGORIES)[number]["value"];

const SCREENSHOT_TYPES = ["image/png", "image/jpeg"];
const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

interface Identity {
  isSignedIn: boolean;
  getToken: () => Promise<string | null>;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
}

interface FeedbackButtonProps {
  /** Tailwind position classes for the floating trigger (override to avoid app chrome). */
  buttonClassName?: string;
  /** Place the trigger in document flow on mobile, keeping it fixed on larger screens. */
  inlineOnMobile?: boolean;
  /** Set false in apps that don't mount a ClerkProvider — submissions are anonymous. */
  withAuth?: boolean;
}

/**
 * Shared floating Feedback button + modal. Mounted once per app so every
 * Set the Edge tool (and future tools) inherits the same feedback entry point.
 * Signed-in submissions are attributed; logged-out visitors submit anonymously.
 */
export function FeedbackButton({ buttonClassName, inlineOnMobile = false, withAuth = true }: FeedbackButtonProps = {}) {
  if (withAuth) return <ClerkFeedbackButton buttonClassName={buttonClassName} inlineOnMobile={inlineOnMobile} />;
  return <FeedbackCore buttonClassName={buttonClassName} inlineOnMobile={inlineOnMobile} identity={null} />;
}

function ClerkFeedbackButton({ buttonClassName, inlineOnMobile }: { buttonClassName?: string; inlineOnMobile: boolean }) {
  const { getToken, isSignedIn } = useAuth();
  const { user } = useUser();
  return (
    <FeedbackCore
      buttonClassName={buttonClassName}
      inlineOnMobile={inlineOnMobile}
      identity={{
        isSignedIn: !!isSignedIn,
        getToken,
        email: user?.primaryEmailAddress?.emailAddress ?? null,
        firstName: user?.firstName ?? null,
        lastName: user?.lastName ?? null,
      }}
    />
  );
}

function FeedbackCore({
  buttonClassName = "bottom-4 right-4",
  inlineOnMobile = false,
  identity,
}: {
  buttonClassName?: string;
  inlineOnMobile?: boolean;
  identity: Identity | null;
}) {
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [category, setCategory] = useState<Category>("general");
  const [message, setMessage] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [errorText, setErrorText] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isSignedIn = !!identity?.isSignedIn;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  function reset() {
    setRating(0);
    setCategory("general");
    setMessage("");
    setGuestEmail("");
    setStatus("idle");
    setErrorText("");
    setScreenshot(null);
  }

  function pickScreenshot(file: File | null) {
    setErrorText("");
    if (!file) {
      setScreenshot(null);
      return;
    }
    if (!SCREENSHOT_TYPES.includes(file.type)) {
      setErrorText("Screenshot must be a PNG or JPG image.");
      return;
    }
    if (file.size > SCREENSHOT_MAX_BYTES) {
      setErrorText("Screenshot must be 5 MB or smaller.");
      return;
    }
    setScreenshot(file);
  }

  async function uploadScreenshot(headers: Record<string, string>): Promise<string | null> {
    if (!screenshot) return null;
    const res = await fetch("/api/feedback/screenshot", {
      method: "POST",
      headers: { ...headers, "Content-Type": screenshot.type },
      body: screenshot,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error ?? "Could not upload screenshot");
    }
    const { objectPath } = await res.json();
    return objectPath;
  }

  async function submit() {
    if (!message.trim()) {
      setErrorText("Add a comment before sending.");
      return;
    }
    setStatus("sending");
    setErrorText("");
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (isSignedIn && identity) {
        const token = await identity.getToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      const screenshotPath = await uploadScreenshot(headers);
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: message.trim(),
          rating: rating || undefined,
          category,
          page: window.location.pathname,
          browser: navigator.userAgent,
          version: APP_VERSION,
          email: (isSignedIn ? identity?.email : guestEmail.trim() || null) ?? undefined,
          firstName: identity?.firstName ?? undefined,
          lastName: identity?.lastName ?? undefined,
          screenshotPath: screenshotPath ?? undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Could not send feedback");
      }
      track(AnalyticsEvents.feedbackSubmitted, { category, rating: rating || null });
      setStatus("sent");
    } catch (err: any) {
      setStatus("error");
      setErrorText(err?.message ?? "Could not send feedback. Try again.");
    }
  }

  return (
    <>
      <button
        onClick={() => {
          reset();
          setOpen(true);
        }}
        className={`${inlineOnMobile ? "static sm:fixed" : "fixed"} ${buttonClassName} z-[90] rounded-full border border-border/60 bg-background/95 px-4 py-2 text-sm font-semibold text-foreground shadow-lg backdrop-blur transition-colors hover:bg-secondary/60`}
        aria-label="Send feedback"
      >
        Feedback
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Send feedback"
        >
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />
          <div className="relative w-full max-w-md rounded-2xl border border-border/60 bg-background p-6 shadow-2xl">
            {status === "sent" ? (
              <div className="text-center">
                <h2 className="font-display text-xl font-extrabold text-foreground">
                  Thanks for helping improve Set the Edge.
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Every suggestion helps shape future releases.
                </p>
                <button
                  onClick={() => setOpen(false)}
                  className="mt-6 w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-background transition-colors hover:bg-primary/90"
                >
                  Close
                </button>
              </div>
            ) : (
              <>
                <h2 className="font-display text-xl font-extrabold text-foreground">Feedback</h2>
                {!isSignedIn && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    You're not signed in, so this is sent anonymously.
                  </p>
                )}

                {!isSignedIn && (
                  <div className="mt-4">
                    <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Email <span className="normal-case font-normal">(optional, if you'd like a reply)</span>
                    </label>
                    <input
                      type="email"
                      value={guestEmail}
                      onChange={(e) => setGuestEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="mt-1 w-full rounded-lg border border-border/60 bg-background p-3 text-sm text-foreground outline-none focus:border-primary"
                    />
                  </div>
                )}

                <div className="mt-4">
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Overall rating
                  </label>
                  <div className="mt-1 flex gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        onClick={() => setRating(n === rating ? 0 : n)}
                        onMouseEnter={() => setHoverRating(n)}
                        onMouseLeave={() => setHoverRating(0)}
                        className={`text-2xl leading-none transition-colors ${
                          n <= (hoverRating || rating) ? "text-primary" : "text-muted-foreground/40"
                        }`}
                        aria-label={`${n} star${n > 1 ? "s" : ""}`}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-4">
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Category
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    {CATEGORIES.map((c) => (
                      <button
                        key={c.value}
                        onClick={() => setCategory(c.value)}
                        className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          category === c.value
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border/60 text-muted-foreground hover:bg-secondary/40"
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-4">
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Comments
                  </label>
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={4}
                    maxLength={5000}
                    placeholder="What's working? What's broken? What should we build?"
                    className="mt-1 w-full rounded-lg border border-border/60 bg-background p-3 text-sm text-foreground outline-none focus:border-primary"
                  />
                </div>

                <div className="mt-4">
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Screenshot <span className="normal-case font-normal">(optional, PNG/JPG up to 5 MB)</span>
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={(e) => {
                      pickScreenshot(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                  {screenshot ? (
                    <div className="mt-1 flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2">
                      <img
                        src={URL.createObjectURL(screenshot)}
                        alt="Screenshot preview"
                        className="h-10 w-10 rounded object-cover"
                      />
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {screenshot.name}
                      </span>
                      <button
                        onClick={() => setScreenshot(null)}
                        className="text-xs font-medium text-muted-foreground transition-colors hover:text-red-500"
                        aria-label="Remove screenshot"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-1 w-full rounded-lg border border-dashed border-border/60 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary/40"
                    >
                      Attach a screenshot
                    </button>
                  )}
                </div>

                {errorText && <p className="mt-2 text-sm text-red-500">{errorText}</p>}

                <div className="mt-4 flex gap-2">
                  <button
                    onClick={submit}
                    disabled={status === "sending"}
                    className="flex-1 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-background transition-colors hover:bg-primary/90 disabled:opacity-60"
                  >
                    {status === "sending" ? "Sending…" : "Send feedback"}
                  </button>
                  <button
                    onClick={() => setOpen(false)}
                    className="rounded-lg border border-border/60 px-4 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/40"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
