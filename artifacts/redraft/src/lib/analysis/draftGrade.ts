// Post-draft grading — a 0–100 grade for the user's completed draft.
//
// The grade blends three components:
//   1. Lineup strength (50 pts): the user's optimal starting-lineup projected
//      points vs the rest of the league (percentile within this draft).
//   2. Market timing (30 pts): how much ADP value the user captured across
//      their picks. This is opportunity-cost context, not a projection verdict.
//   3. Roster construction (20 pts): every starter slot fillable + sensible
//      positional depth behind the starters.
//
// Placeholder picks (K/DST display-name picks) carry no projections; they
// count toward construction (their slots are considered filled) and are
// excluded from lineup/value math.
import type { League } from "@/lib/league";
import type { Draft, DraftPick, Player, Team } from "@/lib/draft/models";
import { isPlaceholderPlayerId } from "@/lib/draft/engine";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";

export interface GradeComponent {
  key: "lineup" | "value" | "construction";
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
  bestPick: PickNote | null;
  biggestReach: PickNote | null;
}

const CORE_POSITIONS = ["QB", "RB", "WR", "TE"] as const;

function playerPoints(p: Player, league: League): number {
  return calculateFantasyPoints(p.activeProjection.stats, league, p.position);
}

/** Optimal projected starting-lineup points for a roster under the league slots. */
export function optimalLineupPoints(roster: Player[], league: League): number {
  const byPos: Record<string, number[]> = { QB: [], RB: [], WR: [], TE: [] };
  for (const p of roster) {
    if (isPlaceholderPlayerId(p.playerId)) continue;
    const pos = p.position.toUpperCase();
    if (pos in byPos) byPos[pos].push(playerPoints(p, league));
  }
  for (const pos of CORE_POSITIONS) byPos[pos].sort((a, b) => b - a);

  let total = 0;
  const take = (pos: string, n: number) => {
    for (let i = 0; i < n; i++) total += byPos[pos].shift() ?? 0;
  };
  take("QB", league.qbSlots);
  take("RB", league.rbSlots);
  take("WR", league.wrSlots);
  take("TE", league.teSlots);

  // Flex: best remaining RB/WR/TE; superflex adds QB to the pool.
  const flexPool = (positions: readonly string[]) =>
    positions
      .flatMap((pos) => byPos[pos].map((pts, i) => ({ pos, i, pts })))
      .sort((a, b) => b.pts - a.pts);
  for (let f = 0; f < league.flexSlots; f++) {
    const best = flexPool(["RB", "WR", "TE"])[0];
    if (!best) break;
    byPos[best.pos].splice(best.i, 1);
    total += best.pts;
  }
  if (league.superflex) {
    const best = flexPool(CORE_POSITIONS)[0];
    if (best) {
      byPos[best.pos].splice(best.i, 1);
      total += best.pts;
    }
  }
  return total;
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
function constructionScore(team: Team, draft: Draft): { score: number; detail: string } {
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

  let needed = league.flexSlots + sfSlots;
  let filled = flexFilled + sfFilled;
  const gaps: string[] = [];
  for (const [pos, need, have] of required) {
    needed += need;
    filled += Math.min(have, need);
    if (have < need) gaps.push(`${pos} ${have}/${need}`);
  }
  if (flexFilled < league.flexSlots) gaps.push(`FLEX ${flexFilled}/${league.flexSlots}`);
  if (sfFilled < sfSlots) gaps.push(`SFLX ${sfFilled}/${sfSlots}`);

  // Depth bonus: at least one bench player behind RB and WR starters.
  const depthOk =
    counts.RB > league.rbSlots && counts.WR > league.wrSlots;
  const slotFraction = needed > 0 ? filled / needed : 1;
  const score = slotFraction * 0.85 + (depthOk ? 0.15 : 0);
  const detail =
    gaps.length === 0
      ? depthOk
        ? "Every starting slot filled with depth behind RB/WR."
        : "Every starting slot filled — thin bench depth at RB/WR."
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
  const rank = lineups.findIndex((l) => l.id === user.id) + 1;
  const n = draft.teams.length;
  // Percentile (1st of n → 1.0; last → 0). Spread grades so a mid finish
  // still lands in a respectable band.
  const pct = n > 1 ? (n - rank) / (n - 1) : 1;
  const lineupScore = 0.35 + 0.65 * pct; // floor: even last place drafted a team

  // ── Draft value vs ADP ───────────────────────────────────────────────────
  const eligibleUserPicks = draft.draftHistory.filter(
    (p) =>
      p.teamId === user.id &&
      !p.isKeeper &&
      !isPlaceholderPlayerId(p.player.playerId),
  );
  const notes: PickNote[] = eligibleUserPicks.flatMap((pick) => {
    // Once a draft pins a market provider, only the captured pick-time value
    // counts. Legacy drafts without source metadata may use player.adp.
    const marketAdp = draft.marketContext
      ? pick.marketAdp
      : (pick.marketAdp ?? pick.player.adp);
    // The Flock Yahoo pool places uncovered players at the end with sentinel
    // ADP 999 for simulation legality; never present that as Yahoo evidence.
    if (
      !Number.isFinite(marketAdp) ||
      (draft.marketContext?.adp.providerId === "yahoo" && marketAdp! >= 999)
    ) {
      return [];
    }
    return [{
      pick,
      marketAdp: marketAdp!,
      adpDelta: pick.overallPick - marketAdp!,
    }];
  });
  const missingMarketPicks = eligibleUserPicks.length - notes.length;
  // Average delta in picks, dampened for early rounds where ADP is tight.
  const avgDelta =
    notes.length > 0
      ? notes.reduce((s, x) => s + x.adpDelta / Math.sqrt(x.pick.round), 0) / notes.length
      : 0;
  // Map avg weighted delta to 0..1: -8 (heavy reaching) → 0, +8 (lots of value) → 1.
  const valueScore = Math.max(0, Math.min(1, 0.5 + avgDelta / 16));

  const sorted = [...notes].sort((a, b) => b.adpDelta - a.adpDelta);
  const bestPick = sorted[0] && sorted[0].adpDelta > 2 ? sorted[0] : null;
  const last = sorted[sorted.length - 1];
  const biggestReach = last && last.adpDelta < -4 ? last : null;

  // ── Roster construction ──────────────────────────────────────────────────
  const construction = constructionScore(user, draft);

  const components: GradeComponent[] = [
    {
      key: "lineup",
      label: "Lineup strength",
      score: Math.round(lineupScore * 50),
      max: 50,
      detail: `Projected starting lineup ranks #${rank} of ${n} teams (${Math.round(
        lineups[rank - 1]?.pts ?? 0,
      )} pts).`,
    },
    {
      key: "value",
      label: "Market timing",
      score: Math.round(valueScore * 30),
      max: 30,
      detail:
        notes.length === 0
          ? `No ${draft.marketContext?.adp.providerLabel ?? "market"} ADP values were available; Market Timing is neutral.`
          : `${avgDelta >= 1
              ? "You consistently selected players after their draft-market ADP."
              : avgDelta <= -1
                ? "Several picks came before draft-market ADP; advisor context is shown below when captured."
                : "Your picks tracked the draft market closely."} ${
              missingMarketPicks > 0
                ? `${notes.length}/${eligibleUserPicks.length} picks had ${draft.marketContext?.adp.providerLabel ?? "market"} ADP; ${missingMarketPicks} uncovered ${missingMarketPicks === 1 ? "pick was" : "picks were"} excluded.`
                : `All ${notes.length} eligible picks had ${draft.marketContext?.adp.providerLabel ?? "market"} ADP.`
            }`,
    },
    {
      key: "construction",
      label: "Roster construction",
      score: Math.round(construction.score * 20),
      max: 20,
      detail: construction.detail,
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
    bestPick,
    biggestReach,
  };
}
