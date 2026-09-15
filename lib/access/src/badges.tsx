/** Subtle BETA badge for navigation, footers, and tool headers. */
export function BetaBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={["brand-beta-badge", className].filter(Boolean).join(" ")}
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
      className={[
        "brand-founder-badge",
        `brand-founder-badge--${size}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className="brand-founder-badge__icon"
        aria-hidden="true"
      >
        <path d="M12 2l2.4 4.86 5.36.78-3.88 3.78.92 5.34L12 14.24l-4.8 2.52.92-5.34L4.24 7.64l5.36-.78L12 2z" />
      </svg>
      Founder
    </span>
  );
}
