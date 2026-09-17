export interface PremiumBadgeProps {
  className?: string;
}

/** Compact shared marker for Premium features. */
export function PremiumBadge({ className = "" }: PremiumBadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center rounded-full border border-amber-400/40 bg-black px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-300",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      Premium
    </span>
  );
}