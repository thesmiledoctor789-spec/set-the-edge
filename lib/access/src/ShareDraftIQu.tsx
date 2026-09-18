import { useState } from "react";
import { track } from "./analytics";

const SHARE_URL = "https://bestballdraftassistant.com/?ref=share";

const INVITE_TEXT = `I've been using DraftIQu for fantasy football — league insights, draft assistants, and season analysis in one place: ${SHARE_URL}`;

/**
 * Share/copy actions are tracked for future referral analytics (no rewards yet).
 */
export function ShareDraftIQu() {
  const [copied, setCopied] = useState<"link" | "invite" | null>(null);

  async function copy(text: string, kind: "link" | "invite") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard unavailable; nothing to do
    }
    track("referral_share", { channel: kind === "link" ? "copy_link" : "copy_invite" });
  }

  function openShare(channel: "x" | "facebook") {
    const url =
      channel === "x"
        ? `https://twitter.com/intent/tweet?text=${encodeURIComponent(INVITE_TEXT)}`
        : `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(SHARE_URL)}`;
    track("referral_share", { channel });
    window.open(url, "_blank", "noopener,noreferrer,width=600,height=500");
  }

  return (
    <section className="rounded-2xl border border-border/60 bg-secondary/20 p-6">
      <h2 className="font-display text-lg font-extrabold text-foreground">Share DraftIQu</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">
        Know someone who plays fantasy football? Send them a link.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          onClick={() => copy(SHARE_URL, "link")}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-background transition-colors hover:bg-primary/90"
        >
          {copied === "link" ? "Copied" : "Copy Link"}
        </button>
        <button
          onClick={() => openShare("x")}
          className="rounded-lg border border-border/60 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary/40"
        >
          Share on X
        </button>
        <button
          onClick={() => openShare("facebook")}
          className="rounded-lg border border-border/60 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary/40"
        >
          Share on Facebook
        </button>
        <button
          onClick={() => copy(INVITE_TEXT, "invite")}
          className="rounded-lg border border-border/60 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary/40"
        >
          {copied === "invite" ? "Copied" : "Copy invitation text"}
        </button>
      </div>
    </section>
  );
}

/** Call once on app load: records referral landings (?ref=...) for analytics. */
export function trackReferralLanding() {
  try {
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (ref) track("referral_click", { ref });
  } catch {
    // never break the app
  }
}
