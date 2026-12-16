/**
 * Canonical analytics event names. Using these constants keeps event names
 * consistent across every Set the Edge artifact and matches the server's allowed
 * event pattern (`[a-z0-9_.:-]`).
 */
export const AnalyticsEvents = {
  visitorSessionStarted: "visitor_session_started",
  pageViewed: "page_viewed",
  toolViewed: "tool_viewed",
  guestDraftStarted: "guest_draft_started",
  guestDraftCompleted: "guest_draft_completed",
  recommendationViewed: "recommendation_viewed",
  tradeCalculatorUsed: "trade_calculator_used",
  seasonPredictorUsed: "season_predictor_used",
  feedbackSubmitted: "feedback_submitted",
  signupPromptShown: "signup_prompt_shown",
  signupStarted: "signup_started",
  accountCreated: "account_created",
  premiumFeatureClicked: "premium_feature_clicked",
  guestConvertedToAccount: "guest_converted_to_account",
} as const;

export type CanonicalEventName = (typeof AnalyticsEvents)[keyof typeof AnalyticsEvents];

/** Accepts canonical names but stays open to ad-hoc event names. */
export type AnalyticsEventName = CanonicalEventName | (string & {});
