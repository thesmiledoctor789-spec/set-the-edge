/** Founder program deadline: Aug 17, 2026 @ 12:00 PM ET (EDT = UTC-4). */
export const FOUNDER_DEADLINE = new Date("2026-08-17T16:00:00.000Z");

export function founderWindowOpen(now: Date = new Date()): boolean {
  return now.getTime() < FOUNDER_DEADLINE.getTime();
}

/** Marketing/auth URLs shared across all DraftIQu apps (absolute paths). */
export const URLS = {
  home: "/",
  pricing: "/pricing",
  account: "/best-ball/account",
  signIn: "/best-ball/sign-in",
  signUp: "/best-ball/sign-up",
} as const;

export const PRICING = {
  monthly: { label: "$12.99", amount: 1299, per: "month" },
  annual: { label: "$69.99", amount: 6999, per: "year" },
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
