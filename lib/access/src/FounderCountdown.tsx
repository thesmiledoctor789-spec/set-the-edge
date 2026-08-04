import { useEffect, useState } from "react";
import { FOUNDER_DEADLINE, founderWindowOpen, URLS } from "./constants";
import { track } from "./analytics";

function getParts() {
  const ms = FOUNDER_DEADLINE.getTime() - Date.now();
  if (ms <= 0) return null;
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return { days, hours, minutes };
}

/**
 * Founder-program countdown (days/hours/minutes). Renders nothing once the
 * deadline has passed, so Founder messaging drops out automatically.
 */
export function FounderCountdown({
  variant = "banner",
  className = "",
}: {
  /** "banner" = full-width strip with CTA; "compact" = inline pill. */
  variant?: "banner" | "compact";
  className?: string;
}) {
  const [parts, setParts] = useState(getParts);

  useEffect(() => {
    const id = setInterval(() => setParts(getParts()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!parts || !founderWindowOpen()) return null;

  const timer = (
    <span className="font-display font-bold tabular-nums text-primary">
      {parts.days}d {parts.hours}h {parts.minutes}m
    </span>
  );

  if (variant === "compact") {
    return (
      <a
        href={URLS.pricing}
        onClick={() => track("upgrade_clicked", { source: "founder_countdown_compact" })}
        className={`inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-primary/20 ${className}`}
      >
        <span className="hidden sm:inline">Founder access ends in</span>
        <span className="sm:hidden">Founders:</span>
        {timer}
      </a>
    );
  }

  return (
    <div
      className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-primary/20 bg-primary/10 px-4 py-2 text-center text-sm text-foreground ${className}`}
    >
      <span>
        Become a <span className="font-semibold">Founding Member</span> before launch.
      </span>
      {timer}
      <a
        href={URLS.pricing}
        onClick={() => track("upgrade_clicked", { source: "founder_countdown_banner" })}
        className="font-semibold text-primary underline-offset-2 hover:underline"
      >
        Learn more
      </a>
    </div>
  );
}
