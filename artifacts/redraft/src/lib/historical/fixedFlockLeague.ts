import {
  createDraft,
  draftPlayer,
} from "@/lib/draft/engine";
import type {
  Draft,
  DraftPick,
  PickDecisionSnapshot,
  Player,
  PlayerSeed,
} from "@/lib/draft/models";
import {
  assessRoster,
  evaluateCandidate,
  fillsStarter,
} from "@/lib/simulation/marketBehaviorEngine";
import { computePlayerValues } from "@/lib/values/playerValueService";
import {
  FLOCK_DRAFT,
  FLOCK_LEAGUE,
  FLOCK_LEAGUE_ID,
  FLOCK_TEAM_NAMES,
} from "@/lib/historical/flockLeague";
import {
  isExtraordinaryFlockTeUpgrade,
  isFlockFixedPositionEligible,
} from "./flockFixedRosterPolicy";

export const FLOCK_FIXED_LEAGUE_ID = "admin-flock-league-fixed";
export const FLOCK_FIXED_LEAGUE_NAME = "Flock League — Fixed";
export const JYNXZI_TEAM_ID = "team-5";
export const JYNXZI_DRAFT_SLOT = 5;

export const JYNXZI_PICK_OVERALLS = FLOCK_DRAFT.draftHistory
  .filter((pick) => pick.teamId === JYNXZI_TEAM_ID)
  .map((pick) => pick.overallPick)
  .sort((a, b) => a - b);

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableJson(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object") {
      return Object.fromEntries(
        Object.entries(item)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, nested]) => [key, normalize(nested)]),
      );
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}

function toSeed(player: Player): PlayerSeed {
  return {
    playerId: player.playerId,
    name: player.name,
    position: player.position,
    nflTeam: player.nflTeam,
    adp: player.adp,
    byeWeek: player.byeWeek,
    defaultProjection: deepClone(player.defaultProjection),
  };
}

function originalPool(): PlayerSeed[] {
  const unique = new Map<string, PlayerSeed>();
  for (const player of [
    ...FLOCK_DRAFT.draftedPlayers,
    ...FLOCK_DRAFT.availablePlayers,
  ]) {
    unique.set(player.playerId, toSeed(player));
  }
  return [...unique.values()];
}

const originalPickByOverall = new Map(
  FLOCK_DRAFT.draftHistory.map((pick) => [pick.overallPick, pick]),
);

function createTimelineBase(): Draft {
  const league = { ...FLOCK_LEAGUE, name: FLOCK_FIXED_LEAGUE_NAME };
  const draft = createDraft(league, originalPool(), {
    userDraftSlot: JYNXZI_DRAFT_SLOT,
    teamNames: FLOCK_TEAM_NAMES,
    ...(FLOCK_DRAFT.marketContext
      ? { marketContext: deepClone(FLOCK_DRAFT.marketContext) }
      : {}),
  });
  return {
    ...draft,
    source: {
      kind: "historical-fixed",
      provider: "yahoo",
      label: FLOCK_FIXED_LEAGUE_NAME,
      parentLeagueId: FLOCK_LEAGUE_ID,
      editableTeamId: JYNXZI_TEAM_ID,
      editablePickOveralls: [...JYNXZI_PICK_OVERALLS],
    },
  };
}

function timelineSeed(draft: Draft): number {
  const key = `${draft.currentOverallPick}:${draft.draftHistory
    .map((pick) => pick.player.playerId)
    .join("|")}`;
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function deterministicTimelineRng(draft: Draft): () => number {
  let state = timelineSeed(draft);
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function originalPlayerIdForCurrentPick(draft: Draft): string {
  const original = originalPickByOverall.get(draft.currentOverallPick);
  if (!original || original.teamId !== draft.currentTeamOnClock) {
    throw new Error(
      `Flock League source pick ${draft.currentOverallPick} does not match the active timeline.`,
    );
  }
  return original.player.playerId;
}

function countRosterPositions(team: Draft["teams"][number]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const player of team.roster) {
    const position = player.position.toUpperCase();
    counts[position] = (counts[position] ?? 0) + 1;
  }
  return counts;
}

function opponentPlayerId(draft: Draft): string {
  if (draft.draftComplete || !draft.currentTeamOnClock) {
    throw new Error("Cannot score a completed Flock timeline.");
  }
  const team = draft.teams.find(
    (candidate) => candidate.id === draft.currentTeamOnClock,
  );
  if (!team) throw new Error("Flock timeline team on the clock was not found.");

  const rng = deterministicTimelineRng(draft);
  const needs = assessRoster(draft, team, 3);
  const positionCounts = countRosterPositions(team);
  const values = computePlayerValues(
    [...draft.availablePlayers, ...team.roster],
    draft.leagueSettings,
    new Map(),
  );
  const marketOrder = [...draft.availablePlayers].sort(
    (left, right) =>
      left.adp - right.adp || left.playerId.localeCompare(right.playerId),
  );
  const marketRank = new Map(
    marketOrder.map((player, index) => [player.playerId, index]),
  );
  const fantasyPoints = draft.availablePlayers.map(
    (player) => values.get(player.playerId)?.fantasyPoints ?? 0,
  );
  const maxPoints = Math.max(...fantasyPoints);
  const minPoints = Math.min(...fantasyPoints);
  const pointSpan = Math.max(1, maxPoints - minPoints);
  const teamsNeedingPosition = new Map<string, number>();
  for (const candidateTeam of draft.teams) {
    const candidateNeeds = assessRoster(draft, candidateTeam, 3);
    for (const position of ["QB", "RB", "WR", "TE", "K", "DST"]) {
      if ((candidateNeeds.starterNeeds[position] ?? 0) > 0) {
        teamsNeedingPosition.set(
          position,
          (teamsNeedingPosition.get(position) ?? 0) + 1,
        );
      }
    }
  }
  const availableByPosition = new Map<string, number>();
  for (const player of draft.availablePlayers) {
    const position = player.position.toUpperCase();
    availableByPosition.set(
      position,
      (availableByPosition.get(position) ?? 0) + 1,
    );
  }

  const evaluations = draft.availablePlayers.flatMap((player) => {
    const position = player.position.toUpperCase();
    const value = values.get(player.playerId);
    const weakestRosteredTePoints =
      position === "TE"
        ? Math.min(
            ...team.roster
              .filter((rostered) => rostered.position.toUpperCase() === "TE")
              .map(
                (rostered) =>
                  values.get(rostered.playerId)?.fantasyPoints ?? 0,
              ),
          )
        : 0;
    const teMarginalValue = Number.isFinite(weakestRosteredTePoints)
      ? (value?.fantasyPoints ?? 0) - weakestRosteredTePoints
      : 0;
    const extraordinaryTeUpgrade =
      position === "TE" &&
      isExtraordinaryFlockTeUpgrade({
        fantasyPoints: value?.fantasyPoints ?? 0,
        marginalValue: teMarginalValue,
        lineupRole: teMarginalValue > 0 ? "upgrade" : "depth",
      });
    if (
      !isFlockFixedPositionEligible(
        team,
        position,
        extraordinaryTeUpgrade,
      )
    ) {
      return [];
    }
    const market = evaluateCandidate(
      draft,
      team,
      {
        playerId: player.playerId,
        name: player.name,
        position,
        adp: player.adp,
      },
      {
        adpWeight: 3.1,
        needWeight: 1.7,
        starterWeight: 1.8,
        flexWeight: 0.35,
        balanceWeight: 5.5,
        qbTimingWeight: 1.4,
        teTimingWeight: 1.1,
        randomWeight: 0,
        adpRankSpan: Math.max(18, Math.min(72, marketOrder.length - 1)),
        depthPickPenalty: 0.05,
        flexOverStarterPenalty: 0.42,
        backupTailRounds: 3,
        rng,
      },
      { needs, rank: marketRank.get(player.playerId) ?? marketOrder.length },
    );

    const valueScore =
      ((value?.fantasyPoints ?? minPoints) - minPoints) / pointSpan;
    const rankScore = Math.max(
      0,
      1 - ((value?.overallRank ?? marketOrder.length) - 1) / 96,
    );
    const fallingScore =
      player.adp < 999
        ? Math.max(0, Math.min(1, (draft.currentOverallPick - player.adp) / 24))
        : 0;

    const have = positionCounts[position] ?? 0;
    let diminishingPenalty = 0;
    if (position === "QB" && have >= draft.leagueSettings.qbSlots) {
      diminishingPenalty = have === draft.leagueSettings.qbSlots ? 2.8 : 5.5;
    } else if (position === "TE" && have >= draft.leagueSettings.teSlots) {
      diminishingPenalty = have === draft.leagueSettings.teSlots ? 1.6 : 4.2;
    } else if (
      (position === "K" && have >= draft.leagueSettings.kSlots) ||
      (position === "DST" && have >= draft.leagueSettings.defSlots)
    ) {
      diminishingPenalty = 7;
    }

    const availableAtPosition = availableByPosition.get(position) ?? 0;
    const demandAtPosition = teamsNeedingPosition.get(position) ?? 0;
    const scarcityScore =
      (needs.starterNeeds[position] ?? 0) > 0 &&
      demandAtPosition > 0 &&
      availableAtPosition <= demandAtPosition * 2
        ? 1
        : 0;
    const lateDraft = needs.remainingPicks <= 5;
    const lateConstructionScore = lateDraft
      ? fillsStarter(position, needs)
        ? 0.9
        : position === "RB" || position === "WR"
          ? 0.35
          : -0.5
      : 0;

    return [{
      playerId: player.playerId,
      adp: player.adp,
      score:
        market.totalScore +
        valueScore * 1.25 +
        rankScore * 0.55 +
        fallingScore * 1.5 +
        scarcityScore * 0.65 +
        lateConstructionScore -
        diminishingPenalty +
        rng() * 0.08,
    }];
  });

  evaluations.sort(
    (left, right) =>
      right.score - left.score ||
      left.adp - right.adp ||
      left.playerId.localeCompare(right.playerId),
  );
  const selected = evaluations[0];
  if (!selected) throw new Error("Flock timeline has no available candidates.");
  return selected.playerId;
}

function advanceOpponentsToJynxzi(draft: Draft): Draft {
  let current = draft;
  while (
    !current.draftComplete &&
    current.currentTeamOnClock !== JYNXZI_TEAM_ID
  ) {
    current = draftPlayer(current, opponentPlayerId(current));
  }
  return current;
}

function replayCommittedPicks(picks: readonly DraftPick[]): Draft {
  let draft = createTimelineBase();
  for (const pick of picks) {
    if (
      draft.draftComplete ||
      draft.currentOverallPick !== pick.overallPick ||
      draft.currentTeamOnClock !== pick.teamId
    ) {
      throw new Error(
        `Fixed draft history diverged at pick ${pick.overallPick}.`,
      );
    }
    draft = draftPlayer(draft, pick.player.playerId, {
      ...(pick.teamId === JYNXZI_TEAM_ID && pick.decisionSnapshot
        ? { decisionSnapshot: pick.decisionSnapshot }
        : {}),
    });
  }
  return draft;
}

export function createFlockFixedDraft(): Draft {
  let fixed = createTimelineBase();
  while (fixed.currentOverallPick < JYNXZI_PICK_OVERALLS[0]) {
    fixed = draftPlayer(fixed, originalPlayerIdForCurrentPick(fixed));
  }
  assertValidFlockFixedDraft(fixed);
  return fixed;
}

export function fixedPickCount(draft: Draft): number {
  return draft.draftHistory.filter(
    (pick) => pick.teamId === JYNXZI_TEAM_ID && !pick.isKeeper,
  ).length;
}

export function draftFlockFixedPlayer(
  draft: Draft,
  playerId: string,
  decisionSnapshot?: PickDecisionSnapshot,
): Draft {
  assertValidFlockFixedDraft(draft);
  if (draft.currentTeamOnClock !== JYNXZI_TEAM_ID || draft.draftComplete) {
    throw new Error("Jynxzi is not currently on the clock.");
  }
  const next = advanceOpponentsToJynxzi(
    draftPlayer(draft, playerId, { decisionSnapshot }),
  );
  assertValidFlockFixedDraft(next);
  return next;
}

export function undoFlockFixedPick(draft: Draft): Draft {
  assertValidFlockFixedDraft(draft);
  let lastJynxziIndex = -1;
  for (let index = draft.draftHistory.length - 1; index >= 0; index -= 1) {
    if (draft.draftHistory[index].teamId === JYNXZI_TEAM_ID) {
      lastJynxziIndex = index;
      break;
    }
  }
  if (lastJynxziIndex === -1) return draft;
  const next = replayCommittedPicks(
    draft.draftHistory.slice(0, lastJynxziIndex),
  );
  assertValidFlockFixedDraft(next);
  return next;
}

/** The Fixed board is the committed alternate timeline. Future cells remain
 * empty until Jynxzi picks and the opponent regeneration pass fills them. */
export function materializeFlockFixedDraft(draft: Draft): Draft {
  assertValidFlockFixedDraft(draft);
  return draft;
}

export function assertValidFlockFixedDraft(draft: Draft): void {
  const source = draft.source;
  if (
    source?.kind !== "historical-fixed" ||
    source.provider !== "yahoo" ||
    source.label !== FLOCK_FIXED_LEAGUE_NAME ||
    source.parentLeagueId !== FLOCK_LEAGUE_ID ||
    source.editableTeamId !== JYNXZI_TEAM_ID ||
    source.editablePickOveralls.length !== JYNXZI_PICK_OVERALLS.length ||
    source.editablePickOveralls.some(
      (overall, index) => overall !== JYNXZI_PICK_OVERALLS[index],
    )
  ) {
    throw new Error("Draft is not the Flock League Fixed scenario.");
  }

  const expectedLeague = {
    ...FLOCK_DRAFT.leagueSettings,
    name: FLOCK_FIXED_LEAGUE_NAME,
  };
  if (JSON.stringify(draft.leagueSettings) !== JSON.stringify(expectedLeague)) {
    throw new Error("Fixed draft league settings no longer match Flock League.");
  }
  if (
    JSON.stringify(draft.marketContext ?? null) !==
    JSON.stringify(FLOCK_DRAFT.marketContext ?? null)
  ) {
    throw new Error("Fixed draft market context no longer matches its source.");
  }
  if (Object.keys(draft.pickOwnerOverrides).length > 0) {
    throw new Error("Fixed draft cannot change pick ownership.");
  }
  if (Object.keys(draft.pendingKeepers).length > 0) {
    throw new Error("Fixed alternate timelines cannot contain keepers.");
  }

  let reconstructed = createTimelineBase();
  let userPickCount = 0;
  for (const pick of draft.draftHistory) {
    if (
      reconstructed.draftComplete ||
      reconstructed.currentOverallPick !== pick.overallPick ||
      reconstructed.currentTeamOnClock !== pick.teamId
    ) {
      throw new Error(`Fixed timeline diverged at pick ${pick.overallPick}.`);
    }
    if (pick.isKeeper || pick.originalTeamId !== undefined) {
      throw new Error("Fixed alternate timelines cannot contain keeper picks.");
    }

    let expectedPlayerId: string;
    if (pick.teamId === JYNXZI_TEAM_ID) {
      if (pick.overallPick !== JYNXZI_PICK_OVERALLS[userPickCount]) {
        throw new Error(
          `Jynxzi selection ${userPickCount + 1} moved from its original draft slot.`,
        );
      }
      expectedPlayerId = pick.player.playerId;
      userPickCount += 1;
    } else {
      expectedPlayerId = opponentPlayerId(reconstructed);
      if (pick.player.playerId !== expectedPlayerId) {
        throw new Error(
          `Regenerated pick ${pick.overallPick} does not match the evaluated alternate timeline.`,
        );
      }
    }

    try {
      reconstructed = draftPlayer(reconstructed, expectedPlayerId, {
        ...(pick.teamId === JYNXZI_TEAM_ID && pick.decisionSnapshot
          ? { decisionSnapshot: pick.decisionSnapshot }
          : {}),
      });
    } catch {
      throw new Error(
        `Fixed timeline player ${expectedPlayerId} was unavailable or duplicated.`,
      );
    }
  }

  if (
    !reconstructed.draftComplete &&
    reconstructed.currentTeamOnClock !== JYNXZI_TEAM_ID
  ) {
    throw new Error("Fixed timeline stopped before Jynxzi's next decision.");
  }
  if (
    !reconstructed.draftComplete &&
    reconstructed.currentOverallPick !== JYNXZI_PICK_OVERALLS[userPickCount]
  ) {
    throw new Error("Fixed draft clock moved from Jynxzi's canonical slot.");
  }
  if (
    reconstructed.draftComplete &&
    userPickCount !== JYNXZI_PICK_OVERALLS.length
  ) {
    throw new Error("Fixed draft completed without all 15 Jynxzi selections.");
  }
  if (stableJson(reconstructed) !== stableJson(draft)) {
    throw new Error("Fixed timeline state does not match its committed history.");
  }
}

export function isValidFlockFixedDraft(draft: Draft | null): draft is Draft {
  if (!draft) return false;
  try {
    assertValidFlockFixedDraft(draft);
    return true;
  } catch {
    return false;
  }
}