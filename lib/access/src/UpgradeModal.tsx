import { useEffect } from "react";
import { track } from "./analytics";
import { PREMIUM_FEATURES, PRICING, URLS } from "./constants";

/**
 * Shown when a Free user taps a Premium feature. Never interrupts drafting on
 * its own — apps open it only from explicit premium entry points.
 */
export function UpgradeModal({
  open,
  onClose,
  feature,
  features,
}: {
  open: boolean;
  onClose: () => void;
  feature?: string;
  /**
   * Optional override for the bullet list. Defaults to the shared
   * {@link PREMIUM_FEATURES}. Pass a tool-specific list when the upgrade is
   * scoped to a particular feature set (e.g. Vegas Value weekly).
   */
  features?: readonly string[];
}) {
  const featureList = features ?? PREMIUM_FEATURES;
  useEffect(() => {
    if (open) track("premium_feature_clicked", { feature: feature ?? "unknown" });
  }, [open, feature]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade to Premium"
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-border/60 bg-background p-6 shadow-2xl">
        <div className="mb-1 inline-flex items-center gap-2 rounded-full bg-primary/15 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-primary">
          Premium
        </div>
        <h2 className="mt-2 font-display text-xl font-extrabold text-foreground">
          {feature ? `${feature} is a Premium feature` : "This is a Premium feature"}
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Upgrade to get it, along with everything else Premium includes:
        </p>
        <ul className="mt-4 space-y-2">
          {featureList.map((f) => (
            <li key={f} className="flex items-start gap-2 text-sm text-foreground">
              <span className="mt-0.5 text-primary">✓</span>
              {f}
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-col gap-2">
          <a
            href={URLS.pricing}
            onClick={() => track("upgrade_clicked", { source: feature ?? "upgrade_modal" })}
            className="w-full rounded-lg bg-primary px-4 py-2.5 text-center text-sm font-bold text-background transition-colors hover:bg-primary/90"
          >
            Upgrade to Premium: {PRICING.monthly.label}/mo or {PRICING.annual.label}/yr
          </a>
          <button
            onClick={onClose}
            className="w-full rounded-lg border border-border/60 px-4 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/40 hover:text-foreground"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
