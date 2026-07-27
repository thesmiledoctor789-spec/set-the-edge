// Pure snake draft engine. No UI concerns — every function takes a Draft and
// returns a new Draft (immutably), so React state, undo, and future
// recommendation logic can all consume the same object.
import type { League } from "@/lib/league";
import {
  Draft,
  DraftDirection,
  DraftPick,
  Player,
  PlayerSeed,
  Team,
  totalPicks,
} from "./models";

// ── Setup ──────────────────────────────────────────────────────────────────────

export interface CreateDraftOptions {
  /** 1-based draft slot for the user's team. Defaults to 1 for now. */
  userDraftSlot?: number;
  /** Custom team names keyed by draft slot. */
  teamNames?: Partial<Record<number, string>>;
}

export function createTeams(league: League, options: CreateDraftOptions = {}): Team[] {
  const userSlot = options.userDraftSlot ?? 1;
  return Array.from({ length: league.size }, (_, i) => {
    const slot = i + 1;
    const isUserTeam = slot === userSlot;
    return {
      id: `team-${slot}`,
      name:
        options.teamNames?.[slot] ?? (isUserTeam ? "Your Team" : `Team ${slot}`),
      draftSlot: slot,
      roster: [],
      isUserTeam,
    };
  });
}

export function createDraft(
  league: League,
  playerPool: PlayerSeed[],
  options: CreateDraftOptions = {},
): Draft {
  const teams = createTeams(league, options);
  const availablePlayers: Player[] = [...playerPool]
    .sort((a, b) => a.adp - b.adp)
    .map((p) => ({ ...p, draftedByTeamId: null }));

  return {
    leagueSettings: league,
    currentRound: 1,
    currentPick: 1,
    currentOverallPick: 1,
    currentTeamOnClock: teamOnClockId(teams, 1, "forward"),
    draftDirection: "forward",
    draftComplete: false,
    teams,
    availablePlayers,
    draftedPlayers: [],
    draftHistory: [],
  };
}

// ── Clock math ─────────────────────────────────────────────────────────────────

/** Which team picks at `pickInRound` given the round's direction. */
function teamOnClockId(
  teams: Team[],
  pickInRound: number,
  direction: DraftDirection,
): string {
  const slot =
    direction === "forward" ? pickInRound : teams.length - pickInRound + 1;
  const team = teams.find((t) => t.draftSlot === slot);
  if (!team) throw new Error(`No team at draft slot ${slot}`);
  return team.id;
}

/** Direction for a 1-based round in a snake draft. */
export function directionForRound(round: number): DraftDirection {
  return round % 2 === 1 ? "forward" : "reverse";
}

// ── Drafting ───────────────────────────────────────────────────────────────────

export function draftPlayer(draft: Draft, playerId: string): Draft {
  if (draft.draftComplete || draft.currentTeamOnClock === null) {
    throw new Error("The draft is complete — no more picks can be made.");
  }
  const playerIndex = draft.availablePlayers.findIndex(
    (p) => p.playerId === playerId,
  );
  if (playerIndex === -1) {
    throw new Error(`Player ${playerId} is not available.`);
  }

  const teamId = draft.currentTeamOnClock;
  const player: Player = {
    ...draft.availablePlayers[playerIndex],
    draftedByTeamId: teamId,
  };

  const pick: DraftPick = {
    overallPick: draft.currentOverallPick,
    round: draft.currentRound,
    pickInRound: draft.currentPick,
    teamId,
    player,
  };

  const teams = draft.teams.map((t) =>
    t.id === teamId ? { ...t, roster: [...t.roster, player] } : t,
  );
  const availablePlayers = draft.availablePlayers.filter(
    (p) => p.playerId !== playerId,
  );

  // Advance the clock. The draft ends when every roster spot is filled or the
  // player pool is exhausted (whichever comes first).
  const nextOverall = draft.currentOverallPick + 1;
  const complete =
    nextOverall > totalPicks(draft.leagueSettings) ||
    availablePlayers.length === 0;

  let nextRound = draft.currentRound;
  let nextPick = draft.currentPick + 1;
  if (nextPick > draft.leagueSettings.size) {
    nextRound += 1;
    nextPick = 1;
  }
  const nextDirection = directionForRound(nextRound);

  return {
    ...draft,
    teams,
    availablePlayers,
    draftedPlayers: [...draft.draftedPlayers, player],
    draftHistory: [...draft.draftHistory, pick],
    currentRound: complete ? draft.currentRound : nextRound,
    currentPick: complete ? draft.currentPick : nextPick,
    currentOverallPick: complete ? draft.currentOverallPick : nextOverall,
    draftDirection: complete ? draft.draftDirection : nextDirection,
    currentTeamOnClock: complete
      ? null
      : teamOnClockId(teams, nextPick, nextDirection),
    draftComplete: complete,
  };
}

// ── Undo ───────────────────────────────────────────────────────────────────────

export function undoLastPick(draft: Draft): Draft {
  const lastPick = draft.draftHistory[draft.draftHistory.length - 1];
  if (!lastPick) return draft;

  const restored: Player = { ...lastPick.player, draftedByTeamId: null };

  const teams = draft.teams.map((t) =>
    t.id === lastPick.teamId
      ? {
          ...t,
          roster: t.roster.filter(
            (p) => p.playerId !== lastPick.player.playerId,
          ),
        }
      : t,
  );

  const availablePlayers = [...draft.availablePlayers, restored].sort(
    (a, b) => a.adp - b.adp,
  );

  const direction = directionForRound(lastPick.round);

  return {
    ...draft,
    teams,
    availablePlayers,
    draftedPlayers: draft.draftedPlayers.filter(
      (p) => p.playerId !== lastPick.player.playerId,
    ),
    draftHistory: draft.draftHistory.slice(0, -1),
    currentRound: lastPick.round,
    currentPick: lastPick.pickInRound,
    currentOverallPick: lastPick.overallPick,
    draftDirection: direction,
    currentTeamOnClock: lastPick.teamId,
    draftComplete: false,
  };
}
