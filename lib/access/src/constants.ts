/** Founder program deadline: Aug 17, 2026 @ 12:00 PM ET (EDT = UTC-4). */
export const FOUNDER_DEADLINE = new Date("2026-08-17T16:00:00.000Z");

export function founderWindowOpen(now: Date = new Date()): boolean {
  return now.getTime() < FOUNDER_DEADLINE.getTime();
}

/** App version reported with feedback submissions. */
export const APP_VERSION = "1.0.0-beta";

/** Marketing/auth URLs shared across all DraftIQu apps (absolute paths). */
export const URLS = {
  home: "/",
  pricing: "/pricing",
  account: "/best-ball/account",
  signIn: "/best-ball/sign-in",
  signUp: "/best-ball/sign-up",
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
  "Advanced trade analysis (coming soon)",
  "Every future premium tool",
] as const;
