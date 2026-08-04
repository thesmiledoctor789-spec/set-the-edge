/** Subtle BETA badge for navigation, footers, and tool headers. */
export function BetaBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border border-primary/40 bg-primary/10 px-1.5 py-px text-[9px] font-bold uppercase tracking-widest text-primary ${className}`}
    >
      Beta
    </span>
  );
}

/** Founder badge with hover text "Founding Member • Lifetime Premium". */
export function FounderBadge({
  className = "",
  size = "sm",
}: {
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <span
      title="Founding Member • Lifetime Premium"
      className={`inline-flex items-center gap-1 rounded-full border border-primary/50 bg-gradient-to-r from-primary/20 to-primary/10 font-bold uppercase tracking-widest text-primary ${
        size === "md" ? "px-2.5 py-1 text-[11px]" : "px-2 py-0.5 text-[9px]"
      } ${className}`}
    >
      <svg viewBox="0 0 24 24" fill="currentColor" className={size === "md" ? "h-3.5 w-3.5" : "h-2.5 w-2.5"}>
        <path d="M12 2l2.4 4.86 5.36.78-3.88 3.78.92 5.34L12 14.24l-4.8 2.52.92-5.34L4.24 7.64l5.36-.78L12 2z" />
      </svg>
      Founder
    </span>
  );
}
