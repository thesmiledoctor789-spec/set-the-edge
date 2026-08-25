// DecisionEngine v0.1 — component scorers.
//
// Each scorer CONSUMES another engine's output and normalizes it to 0–1.
// The Decision Engine never knows HOW a metric was produced — it only maps
// engine outputs onto comparable scores. No metric is recalculated here,
// and no scoring policy is hardcoded: every blend lives in DecisionConfig.
import type { Draft, Player, Team } from "@/lib/draft/models";
import type { PlayerValue } from "@/lib/values/playerValueService";
import type { PlayerForecast, Forecast } from "@/lib/forecast/forecastModels";
import {
  assessRoster,
  evaluateCandidate,
  defaultMarketBehaviorConfig,
} from "@/lib/simulation/marketBehaviorEngine";
import type { DecisionConfig } from "./decisionConfig";
import type { LineupValueRole } from "./decisionModels";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

// ── Player Value Score ─────────────────────────────────────────────────────────
// Value over replacement: a player is worth his PlayerValueEngine points
// ABOVE the replacement-level player at his position — where replacement
// level is set by the league's REMAINING starter demand (unfilled dedicated
// slots plus flex/superflex appetite across every roster, via the
// MarketBehaviorEngine's own roster assessment). Points a roster can never
// start are worth nothing: in a 1-QB league, once most teams have their
// starter, the QB baseline sits right below the top remaining QBs and a
// backup QB's raw points stop inflating his value. No caps or rules — a
// smooth consequence of roster construction.

export interface ValueEvaluation {
  score: number;
  marginalValue: number;
  replacementBaseline: number;
  lineupRole: LineupValueRole;
  displacedPlayerName?: string;
}

type LineupSlotKind = "starter" | "flex" | "superflex";

interface LineupEntry {
  id: string;
  name: string;
  position: string;
  fantasyPoints: number;
  origin: "roster" | "replacement" | "candidate";
}

interface OptimizedLineup {
  total: number;
  selections: Map<
    string,
    { entry: LineupEntry; slot: LineupSlotKind }
  >;
}

const LINEUP_POSITIONS = ["QB", "RB", "WR", "TE", "K", "DST"] as const;
const FLEX_POSITIONS = new Set(["RB", "WR", "TE"]);
const SUPERFLEX_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);

function sortLineupEntries(entries: LineupEntry[]): LineupEntry[] {
  const originPriority: Record<LineupEntry["origin"], number> = {
    candidate: 0,
    roster: 1,
    replacement: 2,
  };
  return [...entries].sort(
    (a, b) =>
      b.fantasyPoints - a.fantasyPoints ||
      originPriority[a.origin] - originPriority[b.origin] ||
      a.id.localeCompare(b.id),
  );
}

function optimizeLineup(entries: LineupEntry[], draft: Draft): OptimizedLineup {
  const league = draft.leagueSettings;
  const byPosition = new Map<string, LineupEntry[]>();
  for (const position of LINEUP_POSITIONS) byPosition.set(position, []);
  for (const entry of entries) {
    const position = entry.position.toUpperCase();
    const list = byPosition.get(position);
    if (list) list.push({ ...entry, position });
  }
  for (const [position, list] of byPosition) {
    byPosition.set(position, sortLineupEntries(list));
  }

  const dedicatedSlots: Record<(typeof LINEUP_POSITIONS)[number], number> = {
    QB: league.qbSlots,
    RB: league.rbSlots,
    WR: league.wrSlots,
    TE: league.teSlots,
    K: league.kSlots,
    DST: league.defSlots,
  };
  const selections: OptimizedLineup["selections"] = new Map();
  const overflow: LineupEntry[] = [];

  for (const position of LINEUP_POSITIONS) {
    const list = byPosition.get(position) ?? [];
    for (const entry of list.slice(0, dedicatedSlots[position])) {
      selections.set(entry.id, { entry, slot: "starter" });
    }
    overflow.push(...list.slice(dedicatedSlots[position]));
  }

  const flex = sortLineupEntries(
    overflow.filter((entry) => FLEX_POSITIONS.has(entry.position)),
  ).slice(0, league.flexSlots);
  const flexIds = new Set(flex.map((entry) => entry.id));
  for (const entry of flex) {
    selections.set(entry.id, { entry, slot: "flex" });
  }

  if (league.superflex) {
    const superflex = sortLineupEntries(
      overflow.filter(
        (entry) =>
          !flexIds.has(entry.id) &&
          SUPERFLEX_POSITIONS.has(entry.position),
      ),
    ).slice(0, 1);
    for (const entry of superflex) {
      selections.set(entry.id, { entry, slot: "superflex" });
    }
  }

  return {
    total: [...selections.values()].reduce(
      (sum, selection) => sum + selection.entry.fantasyPoints,
      0,
    ),
    selections,
  };
}

function buildReplacementLadders(
  draft: Draft,
  values: ReadonlyMap<string, PlayerValue>,
): Map<string, number[]> {
  const demand: Record<string, number> = {
    QB: 0,
    RB: 0,
    WR: 0,
    TE: 0,
    K: 0,
    DST: 0,
  };
  let flexDemand = 0;
  let superflexDemand = 0;
  for (const team of draft.teams) {
    const needs = assessRoster(
      draft,
      team,
      defaultMarketBehaviorConfig.backupTailRounds,
    );
    for (const position of LINEUP_POSITIONS) {
      demand[position] += needs.starterNeeds[position] ?? 0;
    }
    flexDemand += needs.flexNeeds;
    superflexDemand += needs.superflexNeeds;
  }

  const byPosition = new Map<string, number[]>();
  for (const player of draft.availablePlayers) {
    const position = player.position.toUpperCase();
    const list = byPosition.get(position) ?? [];
    list.push(values.get(player.playerId)?.fantasyPoints ?? 0);
    byPosition.set(position, list);
  }
  for (const list of byPosition.values()) list.sort((a, b) => b - a);

  const dedicatedDemand: Record<string, number> = {
    QB: draft.leagueSettings.qbSlots * draft.teams.length,
    RB: draft.leagueSettings.rbSlots * draft.teams.length,
    WR: draft.leagueSettings.wrSlots * draft.teams.length,
    TE: draft.leagueSettings.teSlots * draft.teams.length,
    K: draft.leagueSettings.kSlots * draft.teams.length,
    DST: draft.leagueSettings.defSlots * draft.teams.length,
  };
  const positionFloor = new Map<string, number>();
  for (const [position, list] of byPosition) {
    const count = Math.min(dedicatedDemand[position] ?? 0, list.length);
    positionFloor.set(
      position,
      list[count] ?? list[list.length - 1] ?? 0,
    );
  }

  const cursor = { ...demand };
  for (let slot = 0; slot < Math.round(flexDemand); slot++) {
    let bestPosition: string | null = null;
    let bestMarginal = -Infinity;
    for (const position of ["RB", "WR", "TE"]) {
      const list = byPosition.get(position) ?? [];
      const marginal =
        (list[cursor[position]] ?? -Infinity) -
        (positionFloor.get(position) ?? 0);
      if (marginal > bestMarginal) {
        bestMarginal = marginal;
        bestPosition = position;
      }
    }
    if (!bestPosition || bestMarginal <= 0) break;
    demand[bestPosition]++;
    cursor[bestPosition]++;
  }
  demand.QB += Math.round(superflexDemand);

  const totalLineupSlots =
    draft.leagueSettings.qbSlots +
    draft.leagueSettings.rbSlots +
    draft.leagueSettings.wrSlots +
    draft.leagueSettings.teSlots +
    draft.leagueSettings.flexSlots +
    draft.leagueSettings.kSlots +
    draft.leagueSettings.defSlots +
    (draft.leagueSettings.superflex ? 1 : 0);
  const ladderLength = Math.max(1, totalLineupSlots + 1);
  const ladders = new Map<string, number[]>();
  for (const position of LINEUP_POSITIONS) {
    const list = byPosition.get(position) ?? [];
    const remainingDemand = demand[position] ?? 0;
    const replacementValue =
      remainingDemand > 0 ? (list[remainingDemand] ?? 0) : 0;
    ladders.set(
      position,
      Array(ladderLength).fill(replacementValue),
    );
  }
  return ladders;
}

function eligibleReplacementBaseline(
  lineup: OptimizedLineup,
  position: string,
  fallback: number,
): number {
  const eligible = [...lineup.selections.values()]
    .filter((selection) => {
      if (
        selection.slot === "starter" &&
        selection.entry.position === position
      ) {
        return true;
      }
      if (selection.slot === "flex") return FLEX_POSITIONS.has(position);
      return (
        selection.slot === "superflex" &&
        SUPERFLEX_POSITIONS.has(position)
      );
    })
    .map((selection) => selection.entry.fantasyPoints);
  return eligible.length > 0 ? Math.min(...eligible) : fallback;
}

/**
 * Measures a candidate against the best replacement for a lineup opportunity
 * this user can actually use. The user's current roster is completed with
 * league-replacement players and optimized across dedicated, FLEX, and
 * superflex slots. A filled position therefore produces value only when the
 * candidate improves the playable lineup.
 */
export function buildValueEvaluator(
  draft: Draft,
  userTeam: Team,
  values: ReadonlyMap<string, PlayerValue>,
): (playerId: string) => ValueEvaluation {
  const baseEntries: LineupEntry[] = userTeam.roster.map((player) => ({
    id: player.playerId,
    name: player.name,
    position: player.position.toUpperCase(),
    fantasyPoints: values.get(player.playerId)?.fantasyPoints ?? 0,
    origin: "roster",
  }));

  for (const [position, ladder] of buildReplacementLadders(draft, values)) {
    ladder.forEach((fantasyPoints, index) => {
      baseEntries.push({
        id: `replacement:${position}:${index}`,
        name: `${position} replacement`,
        position,
        fantasyPoints,
        origin: "replacement",
      });
    });
  }

  const availableById = new Map(
    draft.availablePlayers.map((player) => [player.playerId, player]),
  );
  const baselineLineup = optimizeLineup(baseEntries, draft);
  const raw = new Map<string, Omit<ValueEvaluation, "score">>();

  for (const player of draft.availablePlayers) {
    const fantasyPoints = values.get(player.playerId)?.fantasyPoints ?? 0;
    const position = player.position.toUpperCase();
    const candidate: LineupEntry = {
      id: player.playerId,
      name: player.name,
      position,
      fantasyPoints,
      origin: "candidate",
    };
    const candidateLineup = optimizeLineup([...baseEntries, candidate], draft);
    const marginalValue = Math.max(
      0,
      candidateLineup.total - baselineLineup.total,
    );
    const candidateSelection = candidateLineup.selections.get(player.playerId);
    const displaced = [...baselineLineup.selections.values()].find(
      (selection) =>
        !candidateLineup.selections.has(selection.entry.id),
    );
    const replacementBaseline =
      marginalValue > 1e-9
        ? Math.max(0, fantasyPoints - marginalValue)
        : eligibleReplacementBaseline(
            baselineLineup,
            position,
            fantasyPoints,
          );

    let lineupRole: LineupValueRole = "depth";
    if (marginalValue > 1e-9 && candidateSelection) {
      lineupRole =
        displaced?.entry.origin === "roster"
          ? "upgrade"
          : (displaced?.slot ?? candidateSelection.slot);
    }

    const displacedPlayerName =
      displaced?.entry.origin === "roster"
        ? displaced.entry.name
        : undefined;
    raw.set(player.playerId, {
      marginalValue,
      replacementBaseline,
      lineupRole,
      displacedPlayerName,
    });
  }

  const maxMarginalValue = Math.max(
    1,
    ...[...raw.values()].map((result) => result.marginalValue),
  );

  return (playerId): ValueEvaluation => {
    const result = raw.get(playerId);
    if (!result) {
      return {
        score: 0,
        marginalValue: 0,
        replacementBaseline:
          values.get(playerId)?.fantasyPoints ?? 0,
        lineupRole: "depth",
      };
    }
    return {
      ...result,
      score: clamp01(result.marginalValue / maxMarginalValue),
    };
  };
}

export function buildValueScorer(
  draft: Draft,
  userTeam: Team,
  values: ReadonlyMap<string, PlayerValue>,
): (playerId: string) => number {
  const evaluate = buildValueEvaluator(draft, userTeam, values);
  return (playerId) => evaluate(playerId).score;
}

// ── Forecast Score ─────────────────────────────────────────────────────────────
// DraftForecastEngine output: likelihood the player will NOT reach the
// user's next pick. Unlikely survivors ⇒ higher urgency.

export function forecastScore(forecast: PlayerForecast | undefined): number {
  if (!forecast) return 0;
  return clamp01(forecast.chanceDraftedBeforeUserPick);
}

// ── Roster Fit Score ───────────────────────────────────────────────────────────
// A tunable composition of the MarketBehaviorEngine's OWN normalized
// component outputs for the user's team (need / starter / flex / balance).
// The Decision Engine adds no scoring policy of its own — the mix weights
// live in DecisionConfig and the component semantics belong entirely to
// the MarketBehaviorEngine.

export interface RosterFitResult {
  score: number;
  kind: "starter" | "flex" | "depth";
}

export function buildRosterFitScorer(
  draft: Draft,
  userTeam: Team,
  config: DecisionConfig,
): (player: Player, opportunityScore?: number) => RosterFitResult {
  const needs = assessRoster(
    draft,
    userTeam,
    defaultMarketBehaviorConfig.backupTailRounds,
  );
  const mix = config.rosterFitMix;
  const mixTotal =
    mix.starter + mix.flex + mix.need + mix.balance + mix.timing || 1;

  return (player, opportunityScore = 1) => {
    const { componentScores } = evaluateCandidate(
      draft,
      userTeam,
      player,
      // Deterministic: the random component is weight-0 by default and
      // draws no rng in that case.
      {},
      { needs, rank: 0 },
    );
    // Timing: the engine's premature-backup signal (QB/TE) — 1 unless
    // this pick would be an early backup at a onesie position.
    const timingScore =
      componentScores.qbTimingScore * componentScores.teTimingScore;
    const unguardedScore = clamp01(
      (mix.starter * componentScores.starterScore +
        mix.flex * componentScores.flexScore +
        mix.need * componentScores.needScore +
        mix.balance * componentScores.balanceScore +
        mix.timing * timingScore) /
        mixTotal,
    );
    // An open slot is not valuable by itself: the player must improve on the
    // replacement the user can still expect to obtain. Fixed/history products
    // can opt into this guard without changing the default live-draft model.
    const guardStrength = clamp01(config.rosterFitOpportunityGuard);
    const opportunityMultiplier =
      1 -
      guardStrength +
      guardStrength * (0.25 + 0.75 * clamp01(opportunityScore));
    const score = clamp01(unguardedScore * opportunityMultiplier);
    const kind: RosterFitResult["kind"] =
      componentScores.starterScore >= 1
        ? "starter"
        : componentScores.flexScore >= 1
          ? "flex"
          : "depth";
    return { score, kind };
  };
}

// ── Market Pressure Score ──────────────────────────────────────────────────────
// How aggressively the market is likely to take this player before the
// user's next selection. Blends two engine outputs (blend tunable in
// DecisionConfig):
//  • DraftForecastEngine: earliness-weighted draft probability — being
//    drafted immediately is maximum pressure; surviving deep into the
//    window is low pressure.
//  • MarketBehaviorEngine: average demand (need component of
//    evaluateCandidate) across ONLY the opponents who actually pick
//    inside the forecast window (derived from forecast records).

export function buildOpponentDemandScorer(
  draft: Draft,
  userTeam: Team,
  forecast: Forecast,
): (player: Player) => number {
  // Teams that actually draft inside the window, per the forecast's own
  // simulated pick records — not every opponent in the league.
  const windowTeamIds = new Set(
    forecast.records.map((r) => r.teamId),
  );
  windowTeamIds.delete(userTeam.id); // proxy pick, if present
  const contexts = draft.teams
    .filter((t) => windowTeamIds.has(t.id))
    .map((team) => ({
      team,
      needs: assessRoster(
        draft,
        team,
        defaultMarketBehaviorConfig.backupTailRounds,
      ),
    }));
  return (player) => {
    if (contexts.length === 0) return 0;
    let sum = 0;
    for (const { team, needs } of contexts) {
      const { componentScores } = evaluateCandidate(
        draft,
        team,
        player,
        {},
        { needs, rank: 0 },
      );
      sum += componentScores.needScore;
    }
    return clamp01(sum / contexts.length);
  };
}

export function marketPressureScore(
  playerForecast: PlayerForecast | undefined,
  forecast: Forecast,
  opponentDemand: number,
  config: DecisionConfig,
): number {
  if (!playerForecast) return 0;
  const windowSize = Math.max(1, forecast.windowSize);
  // Earliness-weighted draft probability over the pick distribution.
  let earlinessWeighted = 0;
  for (const bin of playerForecast.pickDistribution) {
    const depth = clamp01(
      (bin.pick - forecast.fromOverallPick) / windowSize,
    );
    earlinessWeighted += (bin.count / forecast.simulations) * (1 - depth);
  }
  const { earliness, demand } = config.marketPressureMix;
  const total = earliness + demand || 1;
  return clamp01(
    (earliness * earlinessWeighted + demand * opponentDemand) / total,
  );
}

// ── User Preference Score ──────────────────────────────────────────────────────
// The User Draft Profile's signals blended under a configurable mix. Every
// sub-signal is neutral at 0.5 so players the user has no opinion about
// are unaffected. Preferences INFLUENCE recommendations — the component
// never overrides the engine; the strength slider only scales its outer
// weight.

/** How many user-rank spots behind their best available pick it takes for
 *  the rank signal to fully fade. */
const RANK_DELTA_SPAN = 24;
/** Tiers at or past this count as fully faded tier signal. */
const TIER_SPAN = 10;

export function buildUserPreferenceScorer(
  draft: Draft,
  profile: UserDraftProfile | null | undefined,
  config: DecisionConfig,
): (playerId: string) => number {
  const mix = config.userPreferenceMix;
  if (!profile || Object.keys(profile.players).length === 0) {
    return () => 0.5;
  }

  // The rank signal is ORDINAL: the user's best-ranked AVAILABLE player
  // scores 1.0 and the signal fades over RANK_DELTA_SPAN spots of their
  // own ranking — a cheat sheet is about the user's order, not about how
  // far it deviates from consensus.
  let minUserRank = Infinity;
  for (const p of draft.availablePlayers) {
    const r = profile.players[p.playerId]?.rankOverride;
    if (r !== undefined && r < minUserRank) minUserRank = r;
  }

  return (playerId) => {
    const pref = profile.players[playerId];
    if (!pref) return 0.5;

    // Blend ONLY the signals the user actually set — unset signals are
    // absent, not averaged in as neutral, so a lone fade or favorite is
    // never diluted to near-neutrality.
    let num = 0;
    let den = 0;
    if (pref.rankOverride !== undefined && Number.isFinite(minUserRank)) {
      num +=
        mix.rank *
        clamp01(1 - (pref.rankOverride - minUserRank) / RANK_DELTA_SPAN);
      den += mix.rank;
    }
    if (pref.tier !== undefined) {
      num += mix.tier * clamp01(1 - (pref.tier - 1) / TIER_SPAN);
      den += mix.tier;
    }
    if (pref.favorite) {
      // Slightly below a #1 rank so an explicit top ranking always beats
      // a bare star in cheat-sheet (absolute) mode.
      num += mix.favorite * 0.9;
      den += mix.favorite;
    }
    if (pref.fade) {
      num += mix.fade * 0;
      den += mix.fade;
    }
    return den > 0 ? clamp01(num / den) : 0.5;
  };
}
