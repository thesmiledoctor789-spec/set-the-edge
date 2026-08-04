/**
 * Provider-agnostic analytics facade. Events are posted (fire-and-forget) to
 * the api-server collection endpoint, which logs them and stores them in
 * Postgres. Swap in a third-party provider later by changing this one file.
 */

type TokenGetter = () => Promise<string | null>;

let tokenGetter: TokenGetter | null = null;

/** Register a Clerk token getter so events are attributed to the user. */
export function setAnalyticsTokenGetter(getter: TokenGetter | null): void {
  tokenGetter = getter;
}

export type AnalyticsEvent =
  | "account_created"
  | "founder_granted"
  | "subscription_started"
  | "subscription_renewed"
  | "subscription_cancelled"
  | "upgrade_clicked"
  | "premium_feature_clicked"
  | "tool_opened"
  | "draft_started"
  | "draft_completed"
  | "season_predictor_used"
  | "compare_tool_used"
  | (string & {});

export function track(
  event: AnalyticsEvent,
  props: Record<string, unknown> = {},
): void {
  void (async () => {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (tokenGetter) {
        const token = await tokenGetter();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      await fetch("/api/me/analytics", {
        method: "POST",
        headers,
        body: JSON.stringify({ event, props }),
        keepalive: true,
      });
    } catch {
      /* analytics must never break the app */
    }
  })();
}
