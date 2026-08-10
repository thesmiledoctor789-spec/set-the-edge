import { z } from "zod";

export const scoringOptions = ["Standard", "Half PPR", "Full PPR"] as const;
export type ScoringOption = typeof scoringOptions[number];

export const leagueSizes = [8, 10, 12, 14, 16] as const;
export type LeagueSize = typeof leagueSizes[number];

export const leagueFormSchema = z.object({
  name: z.string().min(1, "League name is required").max(100, "League name is too long"),
  size: z.coerce
    .number()
    .int()
    .refine((n): n is LeagueSize => (leagueSizes as readonly number[]).includes(n), {
      message: "League size must be 8, 10, 12, 14, or 16",
    }),
  scoring: z.enum(scoringOptions),
  qbSlots: z.coerce.number().int().min(0),
  rbSlots: z.coerce.number().int().min(0),
  wrSlots: z.coerce.number().int().min(0),
  teSlots: z.coerce.number().int().min(0),
  flexSlots: z.coerce.number().int().min(0),
  /** Kicker starting slots. Old saved leagues without this field default to 0. */
  kSlots: z.coerce.number().int().min(0).max(2).catch(0).default(0),
  /** Team defense (D/ST) starting slots. Old saved leagues default to 0. */
  defSlots: z.coerce.number().int().min(0).max(2).catch(0).default(0),
  superflex: z.boolean(),
  benchSpots: z.coerce.number().int().min(0),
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

export const defaultLeague: League = {
  name: "",
  size: 12,
  scoring: "Half PPR",
  qbSlots: 1,
  rbSlots: 2,
  wrSlots: 2,
  teSlots: 1,
  flexSlots: 1,
  kSlots: 0,
  defSlots: 0,
  superflex: false,
  benchSpots: 6,
  passingTds: 4,
  passingYards: 25,
  rushYards: 10,
  receivingYards: 10,
  receptionPoints: 0.5,
  rushingTds: 6,
  receivingTds: 6,
  interceptions: -2,
  fumblesLost: -2,
  tePremium: false,
  tePremiumBonus: 0.5,
};
