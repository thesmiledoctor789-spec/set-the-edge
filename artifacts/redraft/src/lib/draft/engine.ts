// DraftEngine v1.0 — pure snake draft engine. No UI concerns — every function takes a Draft and
// returns a new Draft (immutably), so React state, undo, and future
// recommendation logic can all consume the same object.
import type { League } from "@/lib/league";
import { EMPTY_PROJECTION_STATS } from "@/lib/projections/types";
import {
  Draft,
  DraftDirection,
  DraftMarketContext,
  DraftPick,
  PendingKeeper,
  PickDecisionSnapshot,
  Player,
  PlayerSeed,
  Team,
  rosterSpotsPerTeam,
  totalPicks,
} from "./models";

// ── Setup ──────────────────────────────────────────────────────────────────────

/** A keeper assignment made before the draft starts. */
export const DRAFT_ENGINE_VERSION = "1.0.0";

export interface KeeperAssignment {
  /** 1-based draft slot of the team keeping the player. */
  draftSlot: number;
  playerId: string;
  /** 1-based round whose pick this keeper consumes (snake order). */
  round: number;
}

/** A draft-pick trade configured before the draft: the pick that ORIGINALLY
 *  belongs to `fromSlot` in `round` is owned (and made) by the team at
 *  `toSlot`. The chronological slot never moves — only ownership. */
export interface TradedPickAssignment {
  /** 1-based round of the traded pick. */
  round: number;
  /** 1-based draft slot of the pick's original owner. */
  fromSlot: number;
  /** 1-based draft slot of the team that now owns the pick. */
  toSlot: number;
}

export interface CreateDraftOptions {
  /** 1-based draft slot for the user's team. Defaults to 1 for now. */
  userDraftSlot?: number;
  /** Custom team names keyed by draft slot. */
  teamNames?: Partial<Record<number, string>>;
  /** Keepers auto-applied at their scheduled picks. */
  keepers?: KeeperAssignment[];
  /** Traded picks — ownership overrides for specific chronological slots. */
  tradedPicks?: TradedPickAssignment[];
  /** Resolved ADP/projection sources pinned for this draft. */
  marketContext?: DraftMarketContext;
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

/** Overall pick number for a draft slot in a given round (snake order). */
export function overallPickForSlot(
  league: League,
  draftSlot: number,
  round: number,
): number {
  const pickInRound =
    directionForRound(round) === "forward"
      ? draftSlot
      : league.size - draftSlot + 1;
  return (round - 1) * league.size + pickInRound;
}

/** 1-based draft slot whose chronological pick a given overall number is. */
export function slotForOverall(size: number, overall: number): number {
  const round = Math.ceil(overall / size);
  const pickInRound = overall - (round - 1) * size;
  return directionForRound(round) === "forward"
    ? pickInRound
    : size - pickInRound + 1;
}

/** Team id that actually owns (makes) the selection at an overall pick,
 *  honoring traded-pick ownership overrides. */
export function ownerTeamIdForOverall(
  draft: Pick<Draft, "leagueSettings" | "teams" | "pickOwnerOverrides">,
  overall: number,
): string {
  const override = draft.pickOwnerOverrides?.[overall];
  if (override) return override;
  const slot = slotForOverall(draft.leagueSettings.size, overall);
  const team = draft.teams.find((t) => t.draftSlot === slot);
  if (!team) throw new Error(`No team at draft slot ${slot}`);
  return team.id;
}

/** Validate traded picks and build the overall→ownerTeamId override map. */
function buildPickOwnerOverrides(
  league: League,
  tradedPicks: readonly TradedPickAssignment[],
): Record<number, string> {
  const overrides: Record<number, string> = {};
  const maxRound = rosterSpotsPerTeam(league);
  for (const trade of tradedPicks) {
    if (
      !Number.isInteger(trade.round) ||
      trade.round < 1 ||
      trade.round > maxRound
    ) {
      throw new Error(`Traded pick round ${trade.round} is out of range.`);
    }
    for (const slot of [trade.fromSlot, trade.toSlot]) {
      if (!Number.isInteger(slot) || slot < 1 || slot > league.size) {
        throw new Error(`Traded pick slot ${slot} is out of range.`);
      }
    }
    if (trade.fromSlot === trade.toSlot) {
      throw new Error(
        `Traded pick in round ${trade.round}: a team cannot trade a pick to itself.`,
      );
    }
    const overall = overallPickForSlot(league, trade.fromSlot, trade.round);
    if (overrides[overall]) {
      throw new Error(
        `The round ${trade.round} pick of slot ${trade.fromSlot} is traded more than once.`,
      );
    }
    overrides[overall] = `team-${trade.toSlot}`;
  }
  return overrides;
}

export function createDraft(
  league: League,
  playerPool: PlayerSeed[],
  options: CreateDraftOptions = {},
): Draft {
  const teams = createTeams(league, options);
  const pickOwnerOverrides = buildPickOwnerOverrides(
    league,
    options.tradedPicks ?? [],
  );
  let availablePlayers: Player[] = [...playerPool]
    .sort((a, b) => a.adp - b.adp)
    .map((p) => ({
      ...p,
      draftedByTeamId: null,
      customProjection: null,
      activeProjection: p.defaultProjection,
    }));

  // Reserve keeper players out of the pool so no one else can draft them.
  const pendingKeepers: Record<number, PendingKeeper> = {};
  const maxRound = rosterSpotsPerTeam(league);
  const seenPlayers = new Set<string>();
  for (const keeper of options.keepers ?? []) {
    if (keeper.draftSlot < 1 || keeper.draftSlot > league.size) {
      throw new Error(`Keeper draft slot ${keeper.draftSlot} is out of range.`);
    }
    if (!Number.isInteger(keeper.round) || keeper.round < 1 || keeper.round > maxRound) {
      throw new Error(`Keeper round ${keeper.round} is out of range.`);
    }
    if (seenPlayers.has(keeper.playerId)) {
      throw new Error(`Player ${keeper.playerId} is kept more than once.`);
    }
    seenPlayers.add(keeper.playerId);
    const player = availablePlayers.find((p) => p.playerId === keeper.playerId);
    if (!player) {
      throw new Error(`Keeper player ${keeper.playerId} is not in the pool.`);
    }
    // The keeper consumes a pick its team actually OWNS in that round —
    // its original slot pick unless traded away, or a received traded pick.
    const keeperTeamId = `team-${keeper.draftSlot}`;
    let overall: number | null = null;
    for (let slot = 1; slot <= league.size; slot++) {
      const o = overallPickForSlot(league, slot, keeper.round);
      const owner = pickOwnerOverrides[o] ?? `team-${slot}`;
      if (owner === keeperTeamId && !pendingKeepers[o]) {
        if (overall === null || o < overall) overall = o;
      }
    }
    if (overall === null) {
      throw new Error(
        `Keeper for slot ${keeper.draftSlot} round ${keeper.round}: that team owns no available pick in that round (traded away or already used by a keeper).`,
      );
    }
    availablePlayers = availablePlayers.filter(
      (p) => p.playerId !== keeper.playerId,
    );
    pendingKeepers[overall] = { teamId: keeperTeamId, player };
  }

  const draft: Draft = {
    leagueSettings: league,
    ...(options.marketContext ? { marketContext: options.marketContext } : {}),
    currentRound: 1,
    currentPick: 1,
    currentOverallPick: 1,
    currentTeamOnClock:
      pickOwnerOverrides[1] ?? teamOnClockId(teams, 1, "forward"),
    draftDirection: "forward",
    draftComplete: false,
    teams,
    availablePlayers,
    draftedPlayers: [],
    draftHistory: [],
    pendingKeepers,
    pickOwnerOverrides,
  };

  return applyKeepers(draft);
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

/** Records a pick for the team on the clock and advances the clock. */
function commitPick(
  draft: Draft,
  player: Player,
  isKeeper: boolean,
  decisionSnapshot?: PickDecisionSnapshot,
): Draft {
  const teamId = draft.currentTeamOnClock;
  if (draft.draftComplete || teamId === null) {
    throw new Error("The draft is complete, so no more picks can be made.");
  }

  const drafted: Player = { ...player, draftedByTeamId: teamId };

  // Chronological slot owner — differs from teamId only for traded picks.
  const slotTeamId = teamOnClockId(
    draft.teams,
    draft.currentPick,
    draft.draftDirection,
  );

  const pick: DraftPick = {
    overallPick: draft.currentOverallPick,
    round: draft.currentRound,
    pickInRound: draft.currentPick,
    teamId,
    ...(slotTeamId !== teamId ? { originalTeamId: slotTeamId } : {}),
    player: drafted,
    marketAdp: player.adp,
    ...(decisionSnapshot ? { decisionSnapshot } : {}),
    isKeeper,
  };

  const teams = draft.teams.map((t) =>
    t.id === teamId ? { ...t, roster: [...t.roster, drafted] } : t,
  );
  const availablePlayers = isKeeper
    ? draft.availablePlayers
    : draft.availablePlayers.filter((p) => p.playerId !== player.playerId);
  let pendingKeepers = draft.pendingKeepers;
  if (isKeeper) {
    pendingKeepers = { ...pendingKeepers };
    delete pendingKeepers[draft.currentOverallPick];
  }

  // Advance the clock. The draft ends when every roster spot is filled or the
  // player pool (including pending keepers) is exhausted.
  const nextOverall = draft.currentOverallPick + 1;
  const complete =
    nextOverall > totalPicks(draft.leagueSettings) ||
    (availablePlayers.length === 0 &&
      Object.keys(pendingKeepers).length === 0);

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
    pendingKeepers,
    draftedPlayers: [...draft.draftedPlayers, drafted],
    draftHistory: [...draft.draftHistory, pick],
    currentRound: complete ? draft.currentRound : nextRound,
    currentPick: complete ? draft.currentPick : nextPick,
    currentOverallPick: complete ? draft.currentOverallPick : nextOverall,
    draftDirection: complete ? draft.draftDirection : nextDirection,
    currentTeamOnClock: complete
      ? null
      : (draft.pickOwnerOverrides?.[nextOverall] ??
        teamOnClockId(teams, nextPick, nextDirection)),
    draftComplete: complete,
  };
}

/**
 * Auto-applies any keeper scheduled at the current pick, repeating until the
 * clock rests on a normal pick (or the draft completes). If the free-agent
 * pool empties while keepers remain, the remaining keepers are flushed to
 * their rosters at their scheduled picks and the draft completes.
 */
function applyKeepers(draft: Draft): Draft {
  let current = draft;
  while (!current.draftComplete) {
    const keeper = current.pendingKeepers[current.currentOverallPick];
    if (keeper) {
      current = commitPick(current, keeper.player, true);
      continue;
    }
    if (
      current.availablePlayers.length === 0 &&
      Object.keys(current.pendingKeepers).length > 0
    ) {
      current = flushRemainingKeepers(current);
    }
    break;
  }
  return current;
}

/** Pool exhausted: place remaining keepers at their scheduled picks, then end. */
function flushRemainingKeepers(draft: Draft): Draft {
  const size = draft.leagueSettings.size;
  const entries = Object.entries(draft.pendingKeepers)
    .map(([overall, keeper]) => ({ overall: Number(overall), keeper }))
    .sort((a, b) => a.overall - b.overall);

  let teams = draft.teams;
  const history = [...draft.draftHistory];
  const draftedPlayers = [...draft.draftedPlayers];

  for (const { overall, keeper } of entries) {
    const drafted: Player = { ...keeper.player, draftedByTeamId: keeper.teamId };
    const round = Math.ceil(overall / size);
    const slotTeamId = `team-${slotForOverall(size, overall)}`;
    teams = teams.map((t) =>
      t.id === keeper.teamId ? { ...t, roster: [...t.roster, drafted] } : t,
    );
    history.push({
      overallPick: overall,
      round,
      pickInRound: overall - (round - 1) * size,
      teamId: keeper.teamId,
      ...(slotTeamId !== keeper.teamId ? { originalTeamId: slotTeamId } : {}),
      player: drafted,
      isKeeper: true,
    });
    draftedPlayers.push(drafted);
  }

  return {
    ...draft,
    teams,
    draftHistory: history,
    draftedPlayers,
    pendingKeepers: {},
    currentTeamOnClock: null,
    draftComplete: true,
  };
}

// ── Placeholder picks ──────────────────────────────────────────────────────────
// Used by live sync when a provider pick (e.g. K/DST) has no match in the
// local player pool: the clock still advances, the slot shows the provider's
// player, and — because the placeholder never enters availablePlayers — it
// can never be recommended or drafted locally.

export const PLACEHOLDER_PLAYER_PREFIX = "placeholder-";

export function isPlaceholderPlayerId(playerId: string): boolean {
  return playerId.startsWith(PLACEHOLDER_PLAYER_PREFIX);
}

/** Commit a synthetic pick for a player outside the local pool. */
export function draftPlaceholder(
  draft: Draft,
  info: { name: string; position: string },
): Draft {
  if (draft.draftComplete || draft.currentTeamOnClock === null) {
    throw new Error("The draft is complete, so no more picks can be made.");
  }
  const player: Player = {
    playerId: `${PLACEHOLDER_PLAYER_PREFIX}${draft.currentOverallPick}`,
    name: info.name,
    position: info.position.toUpperCase(),
    nflTeam: "",
    adp: Number.MAX_SAFE_INTEGER,
    byeWeek: 0,
    defaultProjection: { source: "placeholder", stats: { ...EMPTY_PROJECTION_STATS } },
    draftedByTeamId: null,
    customProjection: null,
    activeProjection: { source: "placeholder", stats: { ...EMPTY_PROJECTION_STATS } },
  };
  return applyKeepers(commitPick(draft, player, false));
}

export function draftPlayer(
  draft: Draft,
  playerId: string,
  options: { decisionSnapshot?: PickDecisionSnapshot } = {},
): Draft {
  if (draft.draftComplete || draft.currentTeamOnClock === null) {
    throw new Error("The draft is complete, so no more picks can be made.");
  }
  const player = draft.availablePlayers.find((p) => p.playerId === playerId);
  if (!player) {
    throw new Error(`Player ${playerId} is not available.`);
  }
  return applyKeepers(
    commitPick(draft, player, false, options.decisionSnapshot),
  );
}

// ── Undo ───────────────────────────────────────────────────────────────────────

/**
 * Undoes the last *manual* pick. Keeper picks made after it are returned to
 * the pending pool (they re-apply automatically when the clock reaches them
 * again). If only keeper picks exist, nothing is undone.
 */
export function undoLastPick(draft: Draft): Draft {
  const lastManualIndex = findLastManualPickIndex(draft.draftHistory);
  if (lastManualIndex === -1) return draft;

  let teams = draft.teams;
  let draftedPlayers = draft.draftedPlayers;
  const pendingKeepers = { ...draft.pendingKeepers };

  // Return any keeper picks made after the last manual pick to pending.
  for (let i = draft.draftHistory.length - 1; i > lastManualIndex; i--) {
    const pick = draft.draftHistory[i];
    teams = removeFromRoster(teams, pick.teamId, pick.player.playerId);
    draftedPlayers = draftedPlayers.filter(
      (p) => p.playerId !== pick.player.playerId,
    );
    pendingKeepers[pick.overallPick] = {
      teamId: pick.teamId,
      player: { ...pick.player, draftedByTeamId: null },
    };
  }

  const lastPick = draft.draftHistory[lastManualIndex];
  const restored: Player = { ...lastPick.player, draftedByTeamId: null };
  teams = removeFromRoster(teams, lastPick.teamId, lastPick.player.playerId);
  draftedPlayers = draftedPlayers.filter(
    (p) => p.playerId !== lastPick.player.playerId,
  );

  // Placeholder picks (unmatched live-sync players) never return to the
  // pool — they don't exist locally and must stay undraftable.
  const availablePlayers = isPlaceholderPlayerId(restored.playerId)
    ? draft.availablePlayers
    : [...draft.availablePlayers, restored].sort((a, b) => a.adp - b.adp);

  return {
    ...draft,
    teams,
    availablePlayers,
    draftedPlayers,
    pendingKeepers,
    draftHistory: draft.draftHistory.slice(0, lastManualIndex),
    currentRound: lastPick.round,
    currentPick: lastPick.pickInRound,
    currentOverallPick: lastPick.overallPick,
    draftDirection: directionForRound(lastPick.round),
    currentTeamOnClock: lastPick.teamId,
    draftComplete: false,
  };
}

function findLastManualPickIndex(history: DraftPick[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    if (!history[i].isKeeper) return i;
  }
  return -1;
}

function removeFromRoster(
  teams: Team[],
  teamId: string,
  playerId: string,
): Team[] {
  return teams.map((t) =>
    t.id === teamId
      ? { ...t, roster: t.roster.filter((p) => p.playerId !== playerId) }
      : t,
  );
}
