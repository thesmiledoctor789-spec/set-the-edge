export interface PremiumBadgeProps {
  className?: string;
}

/** Compact shared marker for Premium features. */
export function PremiumBadge({ className = "" }: PremiumBadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center rounded-full border border-transparent bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-primary-foreground",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      Premium
    </span>
  );
}