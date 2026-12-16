/**
 * Compatibility export for hosts that still mount the former promotional
 * countdown. Founder eligibility remains enforced by the entitlement service,
 * but Set the Edge no longer uses countdown-based product-status messaging.
 */
export function FounderCountdown({
  variant: _variant = "banner",
  className: _className = "",
}: {
  variant?: "banner" | "compact";
  className?: string;
}) {
  return null;
}
