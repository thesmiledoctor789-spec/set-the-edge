import type { ReactNode } from "react";
import { FEATURES, isFeatureId } from "./features";
import { FeatureLockedState } from "./FeatureLockedState";
import { useEntitlements } from "./useEntitlements";

export interface PremiumGateProps {
  feature: string;
  children: ReactNode;
  className?: string;
}

/**
 * Renders children only when the current server entitlement map explicitly
 * grants the requested feature. Client registry metadata never grants access.
 */
export function PremiumGate({
  feature,
  children,
  className,
}: PremiumGateProps) {
  const { canAccess, isError, isLoading, isSignedIn } = useEntitlements();

  if (isLoading) {
    return <FeatureLockedState reason="loading" feature={feature} className={className} />;
  }
  if (!isSignedIn) {
    return <FeatureLockedState reason="login" feature={feature} className={className} />;
  }
  if (isError || !isFeatureId(feature)) {
    return <FeatureLockedState reason="error" feature={feature} className={className} />;
  }
  if (FEATURES[feature].tier === "COMING_SOON") {
    return <FeatureLockedState reason="comingSoon" feature={FEATURES[feature].label} className={className} />;
  }
  if (!canAccess(feature)) {
    const reason = FEATURES[feature].tier === "PREMIUM" ? "upgrade" : "error";
    return (
      <FeatureLockedState
        reason={reason}
        feature={FEATURES[feature].label}
        className={className}
      />
    );
  }

  return <>{children}</>;
}