import {
  createDraft,
  draftPlayer,
  undoLastPick,
  type KeeperAssignment,
} from "@/lib/draft/engine";
import type {
  Draft,
  PickDecisionSnapshot,
  Player,
  PlayerSeed,
} from "@/lib/draft/models";
import {
  FLOCK_DRAFT,
  FLOCK_LEAGUE,
  FLOCK_LEAGUE_ID,
  FLOCK_TEAM_NAMES,
} from "@/lib/historical/flockLeague";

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

function lockedKeepers(): KeeperAssignment[] {
  return FLOCK_DRAFT.draftHistory
    .filter((pick) => pick.teamId !== JYNXZI_TEAM_ID)
    .map((pick) => {
      const team = FLOCK_DRAFT.teams.find((item) => item.id === pick.teamId);
      if (!team) throw new Error(`Missing original team ${pick.teamId}.`);
      return {
        draftSlot: team.draftSlot,
        playerId: pick.player.playerId,
        round: pick.round,
      };
    });
}

export function createFlockFixedDraft(): Draft {
  const league = { ...FLOCK_LEAGUE, name: FLOCK_FIXED_LEAGUE_NAME };
  const draft = createDraft(league, originalPool(), {
    userDraftSlot: JYNXZI_DRAFT_SLOT,
    teamNames: FLOCK_TEAM_NAMES,
    keepers: lockedKeepers(),
    ...(FLOCK_DRAFT.marketContext
      ? { marketContext: deepClone(FLOCK_DRAFT.marketContext) }
      : {}),
  });
  const fixed: Draft = {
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
  const next = draftPlayer(draft, playerId, { decisionSnapshot });
  assertValidFlockFixedDraft(next);
  return next;
}

export function undoFlockFixedPick(draft: Draft): Draft {
  assertValidFlockFixedDraft(draft);
  const next = undoLastPick(draft);
  assertValidFlockFixedDraft(next);
  return next;
}

/** The engine replays locked selections as scheduled keepers. For the video
 *  board, materialize future locked picks from the immutable original so all
 *  11 frozen teams are visibly complete from the first Jynxzi decision. */
export function materializeFlockFixedDraft(draft: Draft): Draft {
  assertValidFlockFixedDraft(draft);
  const user = draft.teams.find((team) => team.id === JYNXZI_TEAM_ID);
  if (!user) throw new Error("Fixed draft is missing Jynxzi.");

  const teams = FLOCK_DRAFT.teams.map((originalTeam) =>
    originalTeam.id === JYNXZI_TEAM_ID
      ? {
          ...user,
          roster: user.roster.map((player) => deepClone(player)),
        }
      : {
          ...originalTeam,
          isUserTeam: false,
          roster: originalTeam.roster.map((player) => deepClone(player)),
        },
  );
  const allUserHistory = draft.draftHistory.filter(
    (pick) => pick.teamId === JYNXZI_TEAM_ID,
  );
  if (allUserHistory.some((pick) => pick.isKeeper)) {
    throw new Error("Jynxzi cannot have a keeper pick in Fixed.");
  }
  const userPicks = allUserHistory;
  const lockedPicks = FLOCK_DRAFT.draftHistory
    .filter((pick) => pick.teamId !== JYNXZI_TEAM_ID)
    .map((pick) => ({
      ...pick,
      player: deepClone(pick.player),
      isKeeper: true,
    }));
  const history = [...lockedPicks, ...userPicks].sort(
    (a, b) => a.overallPick - b.overallPick,
  );

  return {
    ...draft,
    teams,
    draftHistory: history,
    draftedPlayers: teams.flatMap((team) => team.roster),
  };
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

  const originalPlayers = new Map(
    [...FLOCK_DRAFT.draftedPlayers, ...FLOCK_DRAFT.availablePlayers].map(
      (player) => [player.playerId, player],
    ),
  );
  const immutablePlayerData = (player: Player) => ({
    playerId: player.playerId,
    name: player.name,
    position: player.position,
    nflTeam: player.nflTeam,
    adp: player.adp,
    byeWeek: player.byeWeek,
    defaultProjection: player.defaultProjection,
    customProjection: player.customProjection,
    activeProjection: player.activeProjection,
  });
  const allStatePlayers = [
    ...draft.draftedPlayers,
    ...draft.availablePlayers,
    ...Object.values(draft.pendingKeepers).map((keeper) => keeper.player),
  ];
  if (
    allStatePlayers.length !== originalPlayers.size ||
    new Set(allStatePlayers.map((player) => player.playerId)).size !==
      originalPlayers.size
  ) {
    throw new Error(
      `Fixed draft player state is incomplete or duplicated (${allStatePlayers.length} state rows, ${new Set(allStatePlayers.map((player) => player.playerId)).size} unique, ${originalPlayers.size} expected).`,
    );
  }
  for (const player of allStatePlayers) {
    const original = originalPlayers.get(player.playerId);
    if (
      !original ||
      JSON.stringify(immutablePlayerData(player)) !==
        JSON.stringify(immutablePlayerData(original))
    ) {
      throw new Error(`Fixed draft player ${player.playerId} was altered.`);
    }
  }

  const expectedTeams = new Map(
    FLOCK_DRAFT.teams.map((team) => [team.id, team]),
  );
  if (
    draft.teams.length !== expectedTeams.size ||
    new Set(draft.teams.map((team) => team.id)).size !== expectedTeams.size
  ) {
    throw new Error("Fixed draft team structure was altered.");
  }
  for (const team of draft.teams) {
    const expected = expectedTeams.get(team.id);
    if (
      !expected ||
      team.name !== expected.name ||
      team.draftSlot !== expected.draftSlot ||
      team.isUserTeam !== (team.id === JYNXZI_TEAM_ID)
    ) {
      throw new Error(`Fixed draft team ${team.id} was altered.`);
    }
  }

  const allUserHistory = draft.draftHistory.filter(
    (pick) => pick.teamId === JYNXZI_TEAM_ID,
  );
  if (allUserHistory.some((pick) => pick.isKeeper)) {
    throw new Error("Jynxzi cannot have a keeper pick in Fixed.");
  }

  for (const pick of draft.draftHistory) {
    const expectedRound = Math.ceil(
      pick.overallPick / FLOCK_DRAFT.teams.length,
    );
    const expectedPickInRound =
      ((pick.overallPick - 1) % FLOCK_DRAFT.teams.length) + 1;
    const canonicalPlayer = originalPlayers.get(pick.player.playerId);
    const draftedPlayer = draft.draftedPlayers.find(
      (player) => player.playerId === pick.player.playerId,
    );
    if (
      pick.round !== expectedRound ||
      pick.pickInRound !== expectedPickInRound ||
      pick.originalTeamId !== undefined
    ) {
      throw new Error(`Draft pick ${pick.overallPick} moved coordinates.`);
    }
    if (
      !canonicalPlayer ||
      pick.marketAdp !== canonicalPlayer.adp ||
      JSON.stringify(immutablePlayerData(pick.player)) !==
        JSON.stringify(immutablePlayerData(canonicalPlayer)) ||
      pick.player.draftedByTeamId !== pick.teamId ||
      !draftedPlayer ||
      JSON.stringify(pick.player) !== JSON.stringify(draftedPlayer)
    ) {
      throw new Error(`Draft pick ${pick.overallPick} player data was altered.`);
    }
  }

  const userPicks = allUserHistory;
  if (userPicks.length > JYNXZI_PICK_OVERALLS.length) {
    throw new Error("Fixed draft has too many Jynxzi selections.");
  }
  userPicks.forEach((pick, index) => {
    if (pick.overallPick !== JYNXZI_PICK_OVERALLS[index]) {
      throw new Error(
        `Jynxzi selection ${index + 1} moved from its original draft slot.`,
      );
    }
  });

  const expectedLocked = FLOCK_DRAFT.draftHistory.filter(
    (pick) => pick.teamId !== JYNXZI_TEAM_ID,
  );
  let appliedLockedCount = 0;
  for (const expected of expectedLocked) {
    const applied = draft.draftHistory.find(
      (pick) => pick.overallPick === expected.overallPick,
    );
    const pending = draft.pendingKeepers[expected.overallPick];
    if (
      applied &&
      (pending ||
        applied.teamId !== expected.teamId ||
        applied.player.playerId !== expected.player.playerId ||
        applied.round !== expected.round ||
        applied.pickInRound !== expected.pickInRound ||
        !applied.isKeeper)
    ) {
      throw new Error(`Frozen pick ${expected.overallPick} was altered.`);
    }
    if (
      !applied &&
      (!pending ||
        pending.teamId !== expected.teamId ||
        pending.player.playerId !== expected.player.playerId)
    ) {
      throw new Error(`Frozen pick ${expected.overallPick} is missing.`);
    }
    if (applied) appliedLockedCount += 1;
  }
  const nonUserHistory = draft.draftHistory.filter(
    (pick) => pick.teamId !== JYNXZI_TEAM_ID,
  );
  if (
    nonUserHistory.length !== appliedLockedCount ||
    draft.draftHistory.length !== appliedLockedCount + userPicks.length ||
    Object.keys(draft.pendingKeepers).length !==
      expectedLocked.length - appliedLockedCount
  ) {
    throw new Error("Fixed draft contains an unexpected frozen pick.");
  }

  const historyIds = draft.draftHistory.map((pick) => pick.player.playerId);
  if (
    new Set(historyIds).size !== historyIds.length ||
    historyIds.length !== draft.draftedPlayers.length ||
    historyIds.some(
      (playerId) =>
        !draft.draftedPlayers.some((player) => player.playerId === playerId),
    )
  ) {
    throw new Error("Fixed draft history and drafted players disagree.");
  }
  for (const team of draft.teams) {
    const expectedRoster = draft.draftHistory
      .filter((pick) => pick.teamId === team.id)
      .map((pick) => pick.player.playerId);
    if (
      team.roster.length !== expectedRoster.length ||
      team.roster.some(
        (player, index) => player.playerId !== expectedRoster[index],
      )
    ) {
      throw new Error(`Fixed draft roster ${team.id} disagrees with history.`);
    }
  }

  if (!draft.draftComplete && draft.currentTeamOnClock !== JYNXZI_TEAM_ID) {
    throw new Error("A non-Jynxzi team cannot be editable in Fixed.");
  }
  if (!draft.draftComplete) {
    const expectedOverall = JYNXZI_PICK_OVERALLS[userPicks.length];
    const expectedRound = Math.ceil(expectedOverall / FLOCK_DRAFT.teams.length);
    const expectedPick = ((expectedOverall - 1) % FLOCK_DRAFT.teams.length) + 1;
    if (
      draft.currentOverallPick !== expectedOverall ||
      draft.currentRound !== expectedRound ||
      draft.currentPick !== expectedPick
    ) {
      throw new Error("Fixed draft clock moved from Jynxzi's canonical slot.");
    }
  }
  if (draft.draftComplete && userPicks.length !== JYNXZI_PICK_OVERALLS.length) {
    throw new Error("Fixed draft completed without all 15 Jynxzi selections.");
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