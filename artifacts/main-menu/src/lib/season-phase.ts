/**
 * Where we are in the fantasy calendar, so the home page can lead with what
 * is useful right now instead of pre-season messaging all year.
 *
 * Dates are approximate on purpose: the NFL regular season starts the week
 * after Labor Day and fantasy seasons wrap up in early January.
 */
export type SeasonPhase = "DRAFT_SEASON" | "IN_SEASON" | "OFFSEASON";

export function seasonPhase(now: Date = new Date()): SeasonPhase {
  const month = now.getMonth(); // 0 = January
  const day = now.getDate();
  // June through the first week of September: drafts are happening.
  if (month >= 5 && month <= 7) return "DRAFT_SEASON";
  if (month === 8 && day <= 7) return "DRAFT_SEASON";
  // Second week of September through the first week of January.
  if (month >= 8 || (month === 0 && day <= 7)) return "IN_SEASON";
  return "OFFSEASON";
}

export interface DraftToolsCopy {
  /** Small badge on each draft tool card. */
  tag: string;
  /** Sub-heading under "Draft Tools". */
  blurb: string;
}

export function draftToolsCopy(phase: SeasonPhase): DraftToolsCopy {
  switch (phase) {
    case "DRAFT_SEASON":
      return {
        tag: "Draft season",
        blurb: "Win the draft before the season even begins with our specialized drafting assistants.",
      };
    case "IN_SEASON":
      return {
        tag: "Mock drafts open",
        blurb: "Draft season is over, but the assistants stay open for mock drafts and next year's prep.",
      };
    default:
      return {
        tag: "Offseason prep",
        blurb: "Get ahead of next season: run mock drafts and test strategies before the real ones start.",
      };
  }
}
