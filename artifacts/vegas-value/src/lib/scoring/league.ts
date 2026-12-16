// League scoring-format construction. Copied/adapted from
// artifacts/redraft/src/lib/league.ts — Standard / Half PPR / Full PPR plus a
// TE Premium toggle. Coefficients are NEVER hard-coded downstream: every
// scoring rule comes from the League object built here.
import { z } from "zod";

export const scoringOptions = ["Standard", "Half PPR", "Full PPR"] as const;
export type ScoringOption = (typeof scoringOptions)[number];

export const leagueSizes = [8, 10, 12, 14, 16] as const;
export type LeagueSize = (typeof leagueSizes)[number];

export const leagueFormSchema = z.object({
  name: z.string().max(100, "League name is too long").default("Vegas Value"),
  size: z.coerce
    .number()
    .int()
    .refine(
      (n): n is LeagueSize => (leagueSizes as readonly number[]).includes(n),
      { message: "League size must be 8, 10, 12, 14, or 16" },
    )
    .default(12),
  scoring: z.enum(scoringOptions).default("Half PPR"),
  qbSlots: z.coerce.number().int().min(0).default(1),
  rbSlots: z.coerce.number().int().min(0).default(2),
  wrSlots: z.coerce.number().int().min(0).default(2),
  teSlots: z.coerce.number().int().min(0).default(1),
  flexSlots: z.coerce.number().int().min(0).default(1),
  superflex: z.boolean().default(false),
  passingTds: z.coerce.number(),
  passingYards: z.coerce.number(),
  rushYards: z.coerce.number(),
  receivingYards: z.coerce.number(),
  receptionPoints: z.coerce.number(),
  rushingTds: z.coerce.number(),
  receivingTds: z.coerce.number(),
  /** Points per interception thrown (typically negative). */
  interceptions: z.coerce.number(),
  /** Points per fumble lost (typically negative). */
  fumblesLost: z.coerce.number(),
  tePremium: z.boolean(),
  tePremiumBonus: z.coerce.number().min(0),
});

export type League = z.infer<typeof leagueFormSchema>;

/** Reception points per scoring format (the only cross-format difference). */
const RECEPTION_POINTS: Record<ScoringOption, number> = {
  Standard: 0,
  "Half PPR": 0.5,
  "Full PPR": 1,
};

export interface BuildLeagueOptions {
  scoring: ScoringOption;
  tePremium?: boolean;
  tePremiumBonus?: number;
  size?: LeagueSize;
  qbSlots?: number;
  rbSlots?: number;
  wrSlots?: number;
  teSlots?: number;
  flexSlots?: number;
  superflex?: boolean;
}

/**
 * Build a League scoring object from a scoring format + TE-premium toggle.
 * Standard scoring coefficients (yardage/TD/turnover) are the Set the Edge
 * defaults; the reception coefficient is the ONLY value that varies by
 * format so a single selector drives the whole scoring change.
 */
export function buildLeague(opts: BuildLeagueOptions): League {
  return {
    name: "Vegas Value",
    size: opts.size ?? 12,
    scoring: opts.scoring,
    qbSlots: opts.qbSlots ?? 1,
    rbSlots: opts.rbSlots ?? 2,
    wrSlots: opts.wrSlots ?? 2,
    teSlots: opts.teSlots ?? 1,
    flexSlots: opts.flexSlots ?? 1,
    superflex: opts.superflex ?? false,
    passingTds: 4,
    passingYards: 25,
    rushYards: 10,
    receivingYards: 10,
    receptionPoints: RECEPTION_POINTS[opts.scoring],
    rushingTds: 6,
    receivingTds: 6,
    interceptions: -2,
    fumblesLost: -2,
    tePremium: opts.tePremium ?? false,
    tePremiumBonus: opts.tePremiumBonus ?? 0.5,
  };
}

export const defaultLeague: League = buildLeague({ scoring: "Half PPR" });
