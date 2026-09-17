import { UpgradePrompt } from "./UpgradePrompt";

export type FeatureLockedReason =
  | "loading"
  | "comingSoon"
  | "upgrade"
  | "login"
  | "error";

export interface FeatureLockedStateProps {
  reason: FeatureLockedReason;
  feature?: string;
  className?: string;
}

/** Consistent fail-closed state used by shared feature gates. */
export function FeatureLockedState({
  reason,
  feature,
  className = "",
}: FeatureLockedStateProps) {
  if (reason === "upgrade") {
    return <UpgradePrompt feature={feature} className={className} />;
  }

  const content = {
    loading: {
      title: "Checking access…",
      description: "Please wait while we confirm your account access.",
    },
    comingSoon: {
      title: "Coming soon",
      description: feature
        ? `${feature} is not available yet.`
        : "This feature is not available yet.",
    },
    login: {
      title: "Sign in required",
      description: "Sign in to confirm access to this feature.",
    },
    error: {
      title: "Unable to confirm access",
      description: "We couldn't verify this feature right now. Please try again.",
    },
  }[reason];

  return (
    <div
      role={reason === "error" ? "alert" : "status"}
      className={[
        "rounded-xl border border-amber-400/30 bg-black p-5 text-white",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <h3 className="text-base font-bold text-amber-300">{content.title}</h3>
      <p className="mt-1 text-sm text-white/70">{content.description}</p>
      {reason === "login" ? (
        <a
          href="/sign-in"
          className="mt-4 inline-flex rounded-lg border border-amber-400/50 px-4 py-2 text-sm font-bold text-amber-300 transition-colors hover:bg-amber-400/10"
        >
          Sign in
        </a>
      ) : null}
    </div>
  );
}