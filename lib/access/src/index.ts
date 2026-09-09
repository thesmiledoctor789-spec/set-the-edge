export {
  FOUNDER_DEADLINE,
  founderWindowOpen,
  URLS,
  PRICING,
  PREMIUM_FEATURES,
  APP_VERSION,
} from "./constants";
export { FeedbackButton } from "./FeedbackButton";
export { ShareDraftIQu, trackReferralLanding } from "./ShareDraftIQu";

// Analytics facade + envelope/transport/attribution/session utilities.
export {
  track,
  trackPageView,
  identify,
  initAnalytics,
  setAnalyticsTokenGetter,
  setAnalyticsAccountState,
  resolveAccountState,
  getAnalyticsContextHeaders,
  AnalyticsEvents,
  classifyReferrer,
  parseAttribution,
  getAttribution,
  getVisitorId,
  getOrCreateSession,
  ATTRIBUTION_KEY,
  VISITOR_KEY,
  SESSION_KEY,
  SESSION_INACTIVITY_MS,
  type AnalyticsEvent,
  type AnalyticsEventName,
  type CanonicalEventName,
  type AnalyticsTransport,
  type AnalyticsSendOptions,
  type AccountState,
  type ReferralSource,
  type AttributionState,
  type TouchAttribution,
  type InitAnalyticsOptions,
} from "./analytics";

export { useEntitlements, type Entitlements, type Plan } from "./useEntitlements";
export { RequireAuth } from "./RequireAuth";
export { OptionalAuth } from "./OptionalAuth";
export { useAccountGate, type AccountGate } from "./useAccountGate";
export { SignupPromptModal } from "./SignupPromptModal";
export { UpgradeModal } from "./UpgradeModal";
export { FounderCountdown } from "./FounderCountdown";
export { BetaBadge, FounderBadge } from "./badges";
export {
  resolveClerkNavigation,
  type ClerkNavigationTarget,
} from "./clerkNavigation";
