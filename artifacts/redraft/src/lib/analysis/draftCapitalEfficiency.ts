import type { League } from "@/lib/league";
import type { Draft, DraftPick, Player } from "@/lib/draft/models";
import { isPlaceholderPlayerId } from "@/lib/draft/engine";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import { optimalLineupPoints } from "./optimalLineup";

export const DRAFT_CAPITAL_MAX_SCORE = 10;
export const DRAFT_CAPITAL_NEUTRAL_SCORE = 5;

export interface DraftCapitalPickAudit {
  pick: DraftPick;
  availablePlayerCount: number;
  /** The team's next actual pick (including acquired picks), if any. */
  nextOpportunityOverallPick: number | null;
  /** Best same-position projected replacement left at that opportunity. */
  replacementPoints: number;
  /** Projected points forfeited by waiting for that replacement. */
  waitCost: number;
  /** Earlier capital has more leverage in the aggregate. */
  capitalWeight: number;
  selectedUtility: number;
  bestAlternativeUtility: number;
  opportunityCost: number;
  utilityPercentile: number;
  lineupGain: number;
  depthUtility: number;
  scarcityUtility: number;
  score: number;
}

export interface DraftCapitalEfficiencyAudit {
  entries: DraftCapitalPickAudit[];
  rawScore: number;
  score: number;
  maxScore: typeof DRAFT_CAPITAL_MAX_SCORE;
}

const CORE = new Set(["QB", "RB", "WR", "TE"]);
const clamp = (value: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, value));

function isDiscretionaryOpportunity(pick: DraftPick): boolean {
  return !pick.isKeeper && !isPlaceholderPlayerId(pick.player.playerId);
}

function isGradablePick(pick: DraftPick): boolean {
  return (
    isDiscretionaryOpportunity(pick) &&
    CORE.has(pick.player.position.toUpperCase())
  );
}

function points(player: Player, league: League): number {
  return Math.max(
    0,
    calculateFantasyPoints(player.activeProjection.stats, league, player.position),
  );
}

function demands(position: string, league: League): {
  starters: number;
  usefulBackups: number;
  overflow: number;
} {
  const flex = league.flexSlots;
  const sf = league.superflex ? 1 : 0;
  const benchScale = Math.max(0.5, league.benchSpots / 6);
  switch (position) {
    case "QB":
      return {
        starters: league.qbSlots + sf * 0.8,
        usefulBackups: (league.qbSlots > 0 || sf > 0 ? 1 : 0) * (sf ? 1.5 : 0.75),
        overflow: sf ? 0.14 : 0.025,
      };
    case "RB":
      return {
        starters: league.rbSlots + flex * 0.45 + sf * 0.08,
        usefulBackups: Math.max(1, league.benchSpots * 0.3) * benchScale,
        overflow: 0.1,
      };
    case "WR":
      return {
        starters: league.wrSlots + flex * 0.45 + sf * 0.08,
        usefulBackups: Math.max(1, league.benchSpots * 0.3) * benchScale,
        overflow: 0.1,
      };
    case "TE": {
      const premium = league.tePremium
        ? 1 + Math.min(1, Math.max(0, league.tePremiumBonus))
        : 1;
      return {
        starters: league.teSlots + flex * 0.1 * premium + sf * 0.04,
        usefulBackups:
          (league.teSlots > 0 ? 0.65 : 0) +
          Math.max(0, league.teSlots - 1) * 0.75 +
          (league.tePremium ? 0.8 : 0),
        overflow: league.tePremium || league.teSlots > 1 ? 0.13 : 0.025,
      };
    }
    default:
      return { starters: 0, usefulBackups: 0, overflow: 0 };
  }
}

function depthTier(position: string, roster: Player[], league: League): number {
  const count = roster.filter((player) => player.position.toUpperCase() === position).length;
  const demand = demands(position, league);
  if (count < Math.ceil(demand.starters)) return 1;
  if (count < Math.ceil(demand.starters + demand.usefulBackups)) {
    if (position === "QB") return league.superflex ? 0.58 : 0.3;
    if (position === "TE") {
      return league.tePremium || league.teSlots > 1 ? 0.55 : 0.25;
    }
    return 0.48;
  }
  return demand.overflow;
}

interface UtilityEvidence {
  total: number;
  lineupGain: number;
  depthUtility: number;
  scarcityUtility: number;
}

function candidateUtility(
  player: Player,
  roster: Player[],
  waitAvailable: Player[],
  league: League,
  pointCeiling: number,
): UtilityEvidence {
  const position = player.position.toUpperCase();
  if (!CORE.has(position)) {
    return { total: 0, lineupGain: 0, depthUtility: 0, scarcityUtility: 0 };
  }
  const before = optimalLineupPoints(roster, league);
  const lineupGain = Math.max(
    0,
    optimalLineupPoints([...roster, player], league) - before,
  );
  const quality = clamp(points(player, league) / Math.max(1, pointCeiling));
  const depthUtility = depthTier(position, roster, league) * quality;

  const positionalAlternatives = waitAvailable
    .filter(
      (candidate) =>
        candidate.playerId !== player.playerId &&
        candidate.position.toUpperCase() === position,
    )
    .map((candidate) => points(candidate, league))
    .sort((a, b) => b - a);
  const replacement = positionalAlternatives[0] ?? 0;
  const scarcityUtility = clamp(
    (points(player, league) - replacement) / Math.max(1, pointCeiling),
  );
  const normalizedLineupGain = clamp(lineupGain / Math.max(1, pointCeiling));
  return {
    total:
      normalizedLineupGain * 0.55 +
      depthUtility * 0.3 +
      scarcityUtility * 0.15,
    lineupGain,
    depthUtility,
    scarcityUtility,
  };
}

function retainedUniverse(draft: Draft): Player[] {
  const players = [
    ...draft.availablePlayers,
    ...draft.draftedPlayers,
    ...draft.teams.flatMap((team) => team.roster),
    ...draft.draftHistory.map((pick) => pick.player),
  ];
  const unique = new Map<string, Player>();
  for (const player of players) {
    if (
      !unique.has(player.playerId) &&
      !isPlaceholderPlayerId(player.playerId)
    ) {
      unique.set(player.playerId, player);
    }
  }
  return [...unique.values()];
}

/**
 * Replays retained draft evidence only. It never consults an ADP provider or
 * reruns the advisor, so archived grades remain stable as current data changes.
 */
export function computeDraftCapitalEfficiencyAudit(
  draft: Draft,
  teamId?: string,
): DraftCapitalEfficiencyAudit {
  const team =
    (teamId ? draft.teams.find((candidate) => candidate.id === teamId) : null) ??
    draft.teams.find((candidate) => candidate.isUserTeam);
  if (!team) {
    return {
      entries: [],
      rawScore: DRAFT_CAPITAL_NEUTRAL_SCORE,
      score: DRAFT_CAPITAL_NEUTRAL_SCORE,
      maxScore: DRAFT_CAPITAL_MAX_SCORE,
    };
  }

  const history = [...draft.draftHistory].sort(
    (a, b) => a.overallPick - b.overallPick,
  );
  const universe = retainedUniverse(draft);
  const pointCeiling = Math.max(
    1,
    ...universe.map((player) => points(player, draft.leagueSettings)),
  );
  const entries: DraftCapitalPickAudit[] = [];

  for (const pick of history) {
    if (pick.teamId !== team.id || !isGradablePick(pick)) {
      continue;
    }
    const prior = history.filter(
      (candidate) => candidate.overallPick < pick.overallPick,
    );
    const selectedIds = new Set(prior.map((candidate) => candidate.player.playerId));
    const roster = prior
      .filter((candidate) => candidate.teamId === team.id)
      .map((candidate) => candidate.player);
    const available = universe.filter(
      (player) => !selectedIds.has(player.playerId),
    );
    if (!available.some((player) => player.playerId === pick.player.playerId)) {
      available.push(pick.player);
    }
    const nextOpportunity = history.find(
      (candidate) =>
        candidate.overallPick > pick.overallPick &&
        candidate.teamId === team.id &&
        isDiscretionaryOpportunity(candidate),
    );
    // These selections happen while this team waits. They are no longer
    // candidates at its next actual (not nominal) pick; this is the retained
    // draft's pick-cost and positional replacement evidence.
    const whileWaiting = history.filter(
      (candidate) =>
        candidate.overallPick > pick.overallPick &&
        (nextOpportunity
          ? candidate.overallPick < nextOpportunity.overallPick
          : true),
    );
    const waitUnavailable = new Set(
      whileWaiting.map((candidate) => candidate.player.playerId),
    );
    const waitAvailable = available.filter(
      (player) => !waitUnavailable.has(player.playerId),
    );

    const evaluations = available.map((player) => ({
      player,
      evidence: candidateUtility(
        player,
        roster,
        waitAvailable,
        draft.leagueSettings,
        pointCeiling,
      ),
    }));
    const selected =
      evaluations.find(
        (evaluation) => evaluation.player.playerId === pick.player.playerId,
      )?.evidence ??
      candidateUtility(
        pick.player,
        roster,
        waitAvailable,
        draft.leagueSettings,
        pointCeiling,
      );
    const utilities = evaluations.map((evaluation) => evaluation.evidence.total);
    const bestAlternativeUtility = Math.max(
      0,
      ...evaluations
        .filter(
          (evaluation) => evaluation.player.playerId !== pick.player.playerId,
        )
        .map((evaluation) => evaluation.evidence.total),
    );
    const betterCount = utilities.filter((utility) => utility > selected.total).length;
    const utilityPercentile =
      utilities.length > 1 ? 1 - betterCount / (utilities.length - 1) : 1;
    const efficiency =
      bestAlternativeUtility > 0
        ? clamp(selected.total / bestAlternativeUtility)
        : selected.total > 0
          ? 1
          : 0.5;
    const score = DRAFT_CAPITAL_MAX_SCORE *
      (efficiency * 0.7 + clamp(utilityPercentile) * 0.3);
    const replacementPoints = waitAvailable
      .filter(
        (player) =>
          player.playerId !== pick.player.playerId &&
          player.position.toUpperCase() === pick.player.position.toUpperCase(),
      )
      .reduce(
        (best, player) => Math.max(best, points(player, draft.leagueSettings)),
        0,
      );
    const waitCost = Math.max(
      0,
      points(pick.player, draft.leagueSettings) - replacementPoints,
    );
    const capitalWeight = clamp(1 / Math.sqrt(Math.max(1, pick.round)), 0.35, 1);

    entries.push({
      pick,
      availablePlayerCount: available.length,
      nextOpportunityOverallPick: nextOpportunity?.overallPick ?? null,
      replacementPoints,
      waitCost,
      capitalWeight,
      selectedUtility: selected.total,
      bestAlternativeUtility,
      opportunityCost: Math.max(0, bestAlternativeUtility - selected.total),
      utilityPercentile: clamp(utilityPercentile),
      lineupGain: selected.lineupGain,
      depthUtility: selected.depthUtility,
      scarcityUtility: selected.scarcityUtility,
      score,
    });
  }

  const rawScore =
    entries.length > 0
      ? entries.reduce(
          (sum, entry) => sum + entry.score * entry.capitalWeight,
          0,
        ) /
        entries.reduce((sum, entry) => sum + entry.capitalWeight, 0)
      : DRAFT_CAPITAL_NEUTRAL_SCORE;
  return {
    entries,
    rawScore: clamp(rawScore, 0, DRAFT_CAPITAL_MAX_SCORE),
    score: Math.round(clamp(rawScore, 0, DRAFT_CAPITAL_MAX_SCORE)),
    maxScore: DRAFT_CAPITAL_MAX_SCORE,
  };
}