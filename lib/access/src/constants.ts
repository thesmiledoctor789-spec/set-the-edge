/** Founder program deadline: Aug 17, 2026 @ 12:00 PM ET (EDT = UTC-4). */
export const FOUNDER_DEADLINE = new Date("2026-08-17T16:00:00.000Z");

export function founderWindowOpen(now: Date = new Date()): boolean {
  return now.getTime() < FOUNDER_DEADLINE.getTime();
}

/** App version reported with feedback submissions. */
export const APP_VERSION = "1.0.0";

/** Marketing/auth URLs shared across all Set the Edge apps (absolute paths). */
export const URLS = {
  home: "/",
  pricing: "/pricing",
  account: "/account",
  signIn: "/sign-in",
  signUp: "/sign-up",
} as const;

export const PRICING = {
  monthly: { label: "$12", amount: 1200, per: "month" },
  annual: { label: "$60", amount: 6000, per: "year" },
} as const;

/** Premium capabilities (free plan is otherwise unlimited). */
export const PREMIUM_FEATURES = [
  "Live league sync (Sleeper & ESPN)",
  "Projection editing",
  "Player Compare tool",
  "PDF exports",
  "Custom player rankings with drag-and-drop and tiers",
  "Advanced trade analysis (coming soon)",
  "Every future premium tool",
] as const;

/** Premium custom-rankings benefits (free users keep Set the Edge Market Rankings). */
export const CUSTOM_RANKINGS_BENEFITS = [
  "Multiple custom Ranking Sets built from the Set the Edge market",
  "Drag-and-drop player ordering and Tier View editing",
  "Compare to Market and ranking modes",
  "Publish Changes with full Ranking History",
  "PNG, CSV and clipboard exports",
] as const;
