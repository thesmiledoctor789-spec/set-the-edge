import { track } from "./analytics";

export interface UpgradePromptProps {
  feature?: string;
  className?: string;
  variant?: "card";
  title?: string;
  description?: string;
  ctaLabel?: string;
  href?: string;
}

/** Shared upgrade CTA; discovery surfaces can link to Premium information. */
export function UpgradePrompt({
  feature,
  className = "",
  title,
  description = "View the Premium options available for DraftIQu.",
  ctaLabel = "View pricing",
  href = "/pricing",
}: UpgradePromptProps) {
  return (
    <div
      className={[
        "rounded-xl border border-amber-400/30 bg-black p-5 text-white",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <h3 className="text-base font-bold">
        {title ?? (feature ? `${feature} requires Premium` : "Upgrade to Premium")}
      </h3>
      <p className="mt-1 text-sm text-white/70">
        {description}
      </p>
      <a
        href={href}
        onClick={() => track("upgrade_clicked", { source: feature ?? "upgrade_prompt" })}
        className="mt-4 inline-flex rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-black transition-colors hover:bg-amber-300"
      >
        {ctaLabel}
      </a>
    </div>
  );
}