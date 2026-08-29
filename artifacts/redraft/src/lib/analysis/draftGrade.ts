// Post-draft grading — a 0–100 grade for the user's completed draft.
//
// The grade blends four components:
//   1. Lineup strength (50 pts): the user's optimal starting-lineup projected
//      points vs the rest of the league (rank and projected-point separation).
//   2. Roster construction (30 pts): coverage, starter quality, and useful depth.
//   3. Market timing (10 pts): how much ADP value the user captured across
//      their picks. This is opportunity-cost context, not a projection verdict.
//   4. Draft capital efficiency (10 pts): pick-time roster utility versus the
//      alternatives retained in this draft.
//
// Placeholder picks (K/DST display-name picks) carry no projections; they
// count toward construction (their slots are considered filled) and are
// excluded from lineup/value math.
import type { League } from "@/lib/league";
import type { Draft, DraftPick, Player, Team } from "@/lib/draft/models";
import { isPlaceholderPlayerId } from "@/lib/draft/engine";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import {
  computeMarketTimingAudit,
  type MarketTimingAudit,
} from "./marketTiming";
import {
  computeDraftCapitalEfficiencyAudit,
  type DraftCapitalEfficiencyAudit,
} from "./draftCapitalEfficiency";
import { optimalLineupPoints } from "./optimalLineup";

export { optimalLineupPoints } from "./optimalLineup";

export interface GradeComponent {
  key: "lineup" | "construction" | "value" | "capital";
  label: string;
  score: number;
  max: number;
  detail: string;
}

export interface PickNote {
  pick: DraftPick;
  /** Positive = selected after ADP, negative = selected before ADP. */
  adpDelta: number;
  /** Exact ADP captured on the pick (legacy drafts fall back to player.adp). */
  marketAdp: number;
}

export interface DraftGrade {
  grade: number;
  letter: string;
  components: GradeComponent[];
  /** 1-based rank of the user's projected starting lineup in the league. */
  lineupRank: number;
  teamCount: number;
  /** Human-readable source pinned when the draft began. */
  marketLabel: string;
  /** User picks with an explicit ADP from the pinned market provider. */
  marketPickCount: number;
  /** Eligible user picks excluded because the pinned provider had no ADP. */
  marketMissingPickCount: number;
  /** Complete pick-level evidence behind the Market Timing component. */
  marketTimingAudit: MarketTimingAudit;
  /** Pick-time, retained-data evidence behind Draft Capital Efficiency. */
  capitalEfficiencyAudit: DraftCapitalEfficiencyAudit;
  bestPick: PickNote | null;
  biggestReach: PickNote | null;
}

const CORE_POSITIONS = ["QB", "RB", "WR", "TE"] as const;

function playerPoints(p: Player, league: League): number {
  return calculateFantasyPoints(p.activeProjection.stats, league, p.position);
}

function letterFor(grade: number): string {
  if (grade >= 97) return "A+";
  if (grade >= 93) return "A";
  if (grade >= 90) return "A-";
  if (grade >= 87) return "B+";
  if (grade >= 83) return "B";
  if (grade >= 80) return "B-";
  if (grade >= 77) return "C+";
  if (grade >= 73) return "C";
  if (grade >= 70) return "C-";
  if (grade >= 60) return "D";
  return "F";
}

/** Count how many starter slots the roster can fill (placeholders fill K/DST). */
function constructionScore(
  team: Team,
  draft: Draft,
  bestLineupPoints: number,
): { score: number; detail: string } {
  const league = draft.leagueSettings;
  const counts: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  // Real K/DST are ordinary rostered players (position "K"/"DST"). Live-sync
  // fallback picks are placeholders that live only in draftHistory. Count both
  // — real position match first, placeholder fallback for unmatched sync picks.
  let k = 0;
  let dst = 0;
  const normKdst = (pos: string): "K" | "DST" | null => {
    const p = pos.toUpperCase();
    if (p === "K") return "K";
    if (p === "DST" || p === "DEF" || p === "D/ST") return "DST";
    return null;
  };
  for (const p of team.roster) {
    if (isPlaceholderPlayerId(p.playerId)) continue;
    const pos = p.position.toUpperCase();
    if (pos in counts) {
      counts[pos]++;
      continue;
    }
    const kd = normKdst(pos);
    if (kd === "K") k++;
    else if (kd === "DST") dst++;
  }
  // Placeholder K/DST picks (live-sync fallback) live in draftHistory only.
  for (const pick of draft.draftHistory) {
    if (pick.teamId !== team.id || !isPlaceholderPlayerId(pick.player.playerId)) continue;
    const kd = normKdst(pick.player.position);
    if (kd === "K") k++;
    else if (kd === "DST") dst++;
  }

  const required: Array<[string, number, number]> = [
    ["QB", league.qbSlots, counts.QB],
    ["RB", league.rbSlots, counts.RB],
    ["WR", league.wrSlots, counts.WR],
    ["TE", league.teSlots, counts.TE],
    ["K", league.kSlots, k],
    ["DST", league.defSlots, dst],
  ];
  // Flex fillable by any RB/WR/TE surplus beyond required slots; superflex
  // by any remaining QB/RB/WR/TE surplus after flex (mirrors optimalLineupPoints).
  const rwtSurplus =
    Math.max(0, counts.RB - league.rbSlots) +
    Math.max(0, counts.WR - league.wrSlots) +
    Math.max(0, counts.TE - league.teSlots);
  const flexFilled = Math.min(rwtSurplus, league.flexSlots);
  const sfSurplus =
    rwtSurplus - flexFilled + Math.max(0, counts.QB - league.qbSlots);
  const sfSlots = league.superflex ? 1 : 0;
  const sfFilled = Math.min(sfSurplus, sfSlots);

  const fixedWeights: Record<string, number> = {
    QB: league.superflex ? 1.35 : 1,
    RB: 1,
    WR: 1,
    TE: league.tePremium ? 1.2 : 1,
    K: 0.35,
    DST: 0.35,
  };
  let neededWeight = league.flexSlots + sfSlots * 1.25;
  let filledWeight = flexFilled + sfFilled * 1.25;
  const gaps: string[] = [];
  for (const [pos, need, have] of required) {
    const weight = fixedWeights[pos] ?? 1;
    neededWeight += need * weight;
    filledWeight += Math.min(have, need) * weight;
    if (have < need) gaps.push(`${pos} ${have}/${need}`);
  }
  if (flexFilled < league.flexSlots) gaps.push(`FLEX ${flexFilled}/${league.flexSlots}`);
  if (sfFilled < sfSlots) gaps.push(`SFLX ${sfFilled}/${sfSlots}`);

  const slotFraction = neededWeight > 0 ? filledWeight / neededWeight : 1;
  const userLineupPoints = optimalLineupPoints(team.roster, league);
  const starterQuality =
    bestLineupPoints > 0
      ? Math.min(1, userLineupPoints / bestLineupPoints)
      : slotFraction;

  // Only a league-shaped portion of the bench is useful. QB2/TE2 are lightly
  // weighted in ordinary 1QB/1TE leagues, but become starters or premium depth
  // in SF, multiple-TE, and TE-premium formats.
  const flexShare = league.flexSlots / 2;
  const starterBaselines: Record<string, number> = {
    QB: league.qbSlots + (league.superflex ? 1 : 0),
    RB: league.rbSlots + Math.ceil(flexShare),
    WR: league.wrSlots + Math.floor(flexShare),
    TE: league.teSlots,
  };
  const rawDepthTargets: Record<string, number> = {
    QB:
      league.qbSlots + (league.superflex ? 1 : 0) > 0
        ? league.superflex
          ? 1.25
          : 0.55
        : 0,
    RB: Math.max(0.75, league.benchSpots * 0.3),
    WR: Math.max(0.75, league.benchSpots * 0.3),
    TE:
      league.teSlots > 0
        ? 0.45 +
          Math.max(0, league.teSlots - 1) * 0.7 +
          (league.tePremium ? 0.75 : 0)
        : 0,
  };
  const targetTotal = Object.values(rawDepthTargets).reduce((a, b) => a + b, 0);
  const depthScale =
    targetTotal > 0 ? Math.min(1, league.benchSpots / targetTotal) : 0;
  let depthEarned = 0;
  let depthPossible = 0;
  for (const pos of CORE_POSITIONS) {
    const target = rawDepthTargets[pos] * depthScale;
    depthPossible += target;
    const surplus = Math.max(0, counts[pos] - starterBaselines[pos]);
    const usefulCount = Math.min(target, surplus);
    const positional = team.roster
      .filter((player) => player.position.toUpperCase() === pos)
      .map((player) => playerPoints(player, league))
      .sort((a, b) => b - a);
    const starterIndex = Math.max(0, Math.ceil(starterBaselines[pos]) - 1);
    const starterReference = Math.max(1, positional[starterIndex] ?? positional[0] ?? 1);
    for (let index = 0; index < Math.ceil(usefulCount); index++) {
      const fraction = Math.min(1, usefulCount - index);
      const depthPlayer = positional[Math.ceil(starterBaselines[pos]) + index];
      const quality = Math.min(1, Math.max(0, (depthPlayer ?? 0) / starterReference));
      depthEarned += fraction * quality;
    }
    // Overflow has deliberately tiny utility, with modestly more in scarce formats.
    const overflow = Math.max(0, surplus - target);
    const overflowRate =
      pos === "QB"
        ? league.superflex
          ? 0.08
          : 0.015
        : pos === "TE"
          ? league.tePremium || league.teSlots > 1
            ? 0.08
            : 0.015
          : 0.04;
    depthEarned += Math.min(target * 0.15, overflow * overflowRate);
  }
  const depthQuality =
    depthPossible > 0 ? Math.min(1, depthEarned / depthPossible) : 1;
  const score = slotFraction * 0.5 + starterQuality * 0.3 + depthQuality * 0.2;
  const detail =
    gaps.length === 0
      ? `All required slots are covered; starter quality is ${Math.round(
          starterQuality * 100,
        )}% of the league best with ${Math.round(depthQuality * 100)}% useful depth.`
      : `Unfilled starting slots: ${gaps.join(", ")}.`;
  return { score, detail };
}

export function computeDraftGrade(draft: Draft): DraftGrade | null {
  const user = draft.teams.find((t) => t.isUserTeam);
  if (!user) return null;

  const league = draft.leagueSettings;

  // ── Lineup strength ──────────────────────────────────────────────────────
  const lineups = draft.teams
    .map((t) => ({ id: t.id, pts: optimalLineupPoints(t.roster, league) }))
    .sort((a, b) => b.pts - a.pts);
  const userPoints = lineups.find((lineup) => lineup.id === user.id)?.pts ?? 0;
  const rank = lineups.filter((lineup) => lineup.pts > userPoints).length + 1;
  const n = draft.teams.length;
  // Blend league rank with actual separation. Rank alone overstates tiny gaps;
  // the points term preserves how far the lineup is from this draft's best.
  const pct = n > 1 ? (n - rank) / (n - 1) : 1;
  const bestPoints = lineups[0]?.pts ?? 0;
  const worstPoints = lineups[lineups.length - 1]?.pts ?? 0;
  const separation =
    bestPoints > worstPoints
      ? (userPoints - worstPoints) / (bestPoints - worstPoints)
      : bestPoints > 0
        ? 1
        : 0;
  const lineupScore = 0.25 + 0.75 * (pct * 0.45 + separation * 0.55);

  // ── Draft value vs ADP ───────────────────────────────────────────────────
  const marketTimingAudit = computeMarketTimingAudit(draft, user.id);
  const notes: PickNote[] = marketTimingAudit.entries.flatMap((entry) =>
    entry.marketAdp === null || entry.adpDelta === null
      ? []
      : [{
          pick: entry.pick,
          marketAdp: entry.marketAdp,
          adpDelta: entry.adpDelta,
        }],
  );
  const missingMarketPicks = marketTimingAudit.missingPickCount;
  const eligibleUserPickCount =
    marketTimingAudit.coveredPickCount + marketTimingAudit.missingPickCount;
  const avgDelta = marketTimingAudit.averageWeightedDelta;

  const sorted = [...notes].sort((a, b) => b.adpDelta - a.adpDelta);
  const bestPick = sorted[0] && sorted[0].adpDelta > 2 ? sorted[0] : null;
  const last = sorted[sorted.length - 1];
  const biggestReach = last && last.adpDelta < -4 ? last : null;

  // ── Roster construction ──────────────────────────────────────────────────
  const construction = constructionScore(user, draft, bestPoints);
  const capitalAudit = computeDraftCapitalEfficiencyAudit(draft, user.id);
  const capitalEntries = capitalAudit.entries;
  const strongestCapital = [...capitalEntries].sort((a, b) => b.score - a.score)[0];
  const quietestCapital = [...capitalEntries].sort((a, b) => a.score - b.score)[0];
  const needsMatched =
    capitalEntries.length > 0 &&
    capitalEntries.filter(
      (entry) => entry.lineupGain > 0 || entry.depthUtility >= 0.2,
    ).length /
      capitalEntries.length >=
      0.6;

  const components: GradeComponent[] = [
    {
      key: "lineup",
      label: "Lineup strength",
      score: Math.round(lineupScore * 50),
      max: 50,
      detail: `Projected starting lineup ranks #${rank} of ${n} teams (${Math.round(
         userPoints,
      )} pts).`,
    },
    {
      key: "construction",
      label: "Roster construction",
      score: Math.round(construction.score * 30),
      max: 30,
      detail: construction.detail,
    },
    {
      key: "value",
      label: "Market timing",
      score: marketTimingAudit.score,
      max: 10,
      detail:
        notes.length === 0
          ? `No ${draft.marketContext?.adp.providerLabel ?? "market"} ADP values were available; Market Timing is neutral.`
          : `${avgDelta >= 1
              ? "You consistently selected players after their draft-market ADP."
              : avgDelta <= -1
                ? "Several picks came before draft-market ADP; advisor context is shown below when captured."
                : "Your picks tracked the draft market closely."} ${
              missingMarketPicks > 0
                ? `${notes.length}/${eligibleUserPickCount} picks had ${draft.marketContext?.adp.providerLabel ?? "market"} ADP; ${missingMarketPicks} uncovered ${missingMarketPicks === 1 ? "pick was" : "picks were"} excluded.`
                : `All ${notes.length} eligible picks had ${draft.marketContext?.adp.providerLabel ?? "market"} ADP.`
            }`,
    },
    {
      key: "capital",
      label: "Draft capital efficiency",
      score: capitalAudit.score,
      max: 10,
      detail:
        capitalEntries.length === 0
          ? "No eligible selections to replay; Draft Capital Efficiency is neutral."
          : `${capitalEntries.length} selections replayed against each pick's next opportunity. ${
              needsMatched
                ? "Opportunities generally matched roster needs."
                : "The replay found a mix of immediate needs and depth opportunities."
            } Strongest fit: ${strongestCapital.pick.player.name} (pick ${
              strongestCapital.pick.overallPick
            }, ${Math.round(strongestCapital.waitCost)}-point wait cost). ${
              quietestCapital.pick.overallPick !== strongestCapital.pick.overallPick
                ? `Most nuanced decision: ${quietestCapital.pick.player.name} (pick ${quietestCapital.pick.overallPick}, ${Math.round(quietestCapital.waitCost)}-point wait cost).`
                : ""
            }`,
    },
  ];

  const grade = Math.max(
    0,
    Math.min(100, components.reduce((s, c) => s + c.score, 0)),
  );

  return {
    grade,
    letter: letterFor(grade),
    components,
    lineupRank: rank,
    teamCount: n,
    marketLabel: draft.marketContext?.adp.providerLabel
      ? `${draft.marketContext.adp.providerLabel} market`
      : "draft market",
    marketPickCount: notes.length,
    marketMissingPickCount: missingMarketPicks,
    marketTimingAudit,
    capitalEfficiencyAudit: capitalAudit,
    bestPick,
    biggestReach,
  };
}
