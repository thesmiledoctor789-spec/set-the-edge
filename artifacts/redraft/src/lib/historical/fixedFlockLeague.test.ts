import { afterEach, describe, expect, it } from "vitest";
import { computeDraftGrade } from "@/lib/analysis/draftGrade";
import { deserializeDraft, serializeDraft } from "@/lib/draft/serialization";
import {
  deleteSavedLeague,
  getSavedLeague,
  saveLeagueWithId,
} from "@/lib/league/leagueStore";
import {
  FLOCK_DRAFT,
  FLOCK_LEAGUE_ID,
} from "@/lib/historical/flockLeague";
import {
  FLOCK_FIXED_LEAGUE_ID,
  JYNXZI_PICK_OVERALLS,
  JYNXZI_TEAM_ID,
  assertValidFlockFixedDraft,
  createFlockFixedDraft,
  draftFlockFixedPlayer,
  fixedPickCount,
  materializeFlockFixedDraft,
  isValidFlockFixedDraft,
  undoFlockFixedPick,
} from "./fixedFlockLeague";

afterEach(() => deleteSavedLeague(FLOCK_FIXED_LEAGUE_ID));

describe("Flock League Fixed draft", () => {
  it("deep-copies the source while reopening only Jynxzi's 15 coordinates", () => {
    const before = JSON.stringify(FLOCK_DRAFT);
    const fixed = createFlockFixedDraft();
    const materialized = materializeFlockFixedDraft(fixed);

    expect(JSON.stringify(FLOCK_DRAFT)).toBe(before);
    expect(fixed.source).toMatchObject({
      kind: "historical-fixed",
      parentLeagueId: FLOCK_LEAGUE_ID,
      editableTeamId: JYNXZI_TEAM_ID,
      editablePickOveralls: JYNXZI_PICK_OVERALLS,
    });
    expect(JYNXZI_PICK_OVERALLS).toHaveLength(15);
    expect(fixed.currentOverallPick).toBe(JYNXZI_PICK_OVERALLS[0]);
    expect(fixedPickCount(fixed)).toBe(0);

    const originalJynxzi = FLOCK_DRAFT.teams.find(
      (team) => team.id === JYNXZI_TEAM_ID,
    )!;
    for (const player of originalJynxzi.roster) {
      expect(
        fixed.availablePlayers.some(
          (available) => available.playerId === player.playerId,
        ),
      ).toBe(true);
    }

    for (const originalTeam of FLOCK_DRAFT.teams.filter(
      (team) => team.id !== JYNXZI_TEAM_ID,
    )) {
      const fixedTeam = materialized.teams.find(
        (team) => team.id === originalTeam.id,
      )!;
      expect(fixedTeam.roster.map((player) => player.playerId)).toEqual(
        originalTeam.roster.map((player) => player.playerId),
      );
      for (const player of originalTeam.roster) {
        expect(
          fixed.availablePlayers.some(
            (available) => available.playerId === player.playerId,
          ),
        ).toBe(false);
      }
    }
    expect(materialized.draftHistory).toHaveLength(165);

    const originalPlayer = FLOCK_DRAFT.draftedPlayers[0];
    const fixedPlayer = [
      ...fixed.draftedPlayers,
      ...fixed.availablePlayers,
      ...Object.values(fixed.pendingKeepers).map((keeper) => keeper.player),
    ].find((player) => player.playerId === originalPlayer.playerId)!;
    expect(fixedPlayer.defaultProjection).not.toBe(
      originalPlayer.defaultProjection,
    );
    const sourceProjection = JSON.stringify(originalPlayer.defaultProjection);
    (
      fixedPlayer.defaultProjection.stats as Record<string, number>
    ).__aliasProbe = 999;
    expect(JSON.stringify(originalPlayer.defaultProjection)).toBe(
      sourceProjection,
    );
    if (fixed.marketContext && FLOCK_DRAFT.marketContext) {
      expect(fixed.marketContext).not.toBe(FLOCK_DRAFT.marketContext);
      fixed.marketContext.adp.providerLabel = "Alias probe";
      expect(FLOCK_DRAFT.marketContext.adp.providerLabel).not.toBe(
        "Alias probe",
      );
    }
  });

  it("makes a manual or recommended pick unavailable and advances over locked teams", () => {
    const fixed = createFlockFixedDraft();
    const selected = fixed.availablePlayers[0];
    const next = draftFlockFixedPlayer(fixed, selected.playerId, {
      recommendationRank: 1,
      overallScore: 9.4,
      positiveFactors: ["value", "rosterFit"],
    });

    expect(fixedPickCount(next)).toBe(1);
    expect(next.currentOverallPick).toBe(JYNXZI_PICK_OVERALLS[1]);
    expect(
      next.availablePlayers.some(
        (player) => player.playerId === selected.playerId,
      ),
    ).toBe(false);
    const pick = next.draftHistory.find(
      (item) => item.teamId === JYNXZI_TEAM_ID && !item.isKeeper,
    );
    expect(pick?.overallPick).toBe(JYNXZI_PICK_OVERALLS[0]);
    expect(pick?.decisionSnapshot?.recommendationRank).toBe(1);
    expect(
      next.draftHistory
        .filter((item) => item.teamId !== JYNXZI_TEAM_ID)
        .every((item) => item.isKeeper),
    ).toBe(true);
  });

  it("undo restores the selected player and exact previous Jynxzi slot", () => {
    const fixed = createFlockFixedDraft();
    const selected = fixed.availablePlayers[0];
    const picked = draftFlockFixedPlayer(fixed, selected.playerId);
    const undone = undoFlockFixedPick(picked);

    expect(fixedPickCount(undone)).toBe(0);
    expect(undone.currentOverallPick).toBe(JYNXZI_PICK_OVERALLS[0]);
    expect(
      undone.availablePlayers.some(
        (player) => player.playerId === selected.playerId,
      ),
    ).toBe(true);
    expect(materializeFlockFixedDraft(undone).draftHistory).toHaveLength(165);
  });

  it("completes a valid 12-team draft without moving any frozen selection", () => {
    let fixed = createFlockFixedDraft();
    while (!fixed.draftComplete) {
      fixed = draftFlockFixedPlayer(
        fixed,
        fixed.availablePlayers[0].playerId,
      );
    }

    expect(fixedPickCount(fixed)).toBe(15);
    expect(fixed.draftHistory).toHaveLength(180);
    expect(fixed.teams).toHaveLength(12);
    expect(fixed.teams.every((team) => team.roster.length === 15)).toBe(true);
    expect(new Set(fixed.draftedPlayers.map((player) => player.playerId)).size).toBe(
      180,
    );
    expect(
      fixed.draftHistory
        .filter((pick) => pick.teamId === JYNXZI_TEAM_ID && !pick.isKeeper)
        .map((pick) => pick.overallPick),
    ).toEqual(JYNXZI_PICK_OVERALLS);

    for (const originalPick of FLOCK_DRAFT.draftHistory.filter(
      (pick) => pick.teamId !== JYNXZI_TEAM_ID,
    )) {
      const fixedPick = fixed.draftHistory.find(
        (pick) => pick.overallPick === originalPick.overallPick,
      );
      expect(fixedPick?.teamId).toBe(originalPick.teamId);
      expect(fixedPick?.player.playerId).toBe(originalPick.player.playerId);
    }
    expect(computeDraftGrade(fixed)).not.toBeNull();
    expect(computeDraftGrade(FLOCK_DRAFT)).not.toBeNull();
  });

  it("persists progress independently and keeps deterministic creation idempotent", () => {
    const fixed = createFlockFixedDraft();
    const progressed = draftFlockFixedPlayer(
      fixed,
      fixed.availablePlayers[0].playerId,
    );
    saveLeagueWithId(FLOCK_FIXED_LEAGUE_ID, progressed.leagueSettings, {
      draft: serializeDraft(progressed),
    });
    saveLeagueWithId(FLOCK_FIXED_LEAGUE_ID, fixed.leagueSettings, {
      draft: serializeDraft(fixed),
    });

    const restored = deserializeDraft(
      getSavedLeague(FLOCK_FIXED_LEAGUE_ID)?.draft,
    );
    expect(restored?.source?.kind).toBe("historical-fixed");
    expect(restored && fixedPickCount(restored)).toBe(1);
    expect(getSavedLeague(FLOCK_LEAGUE_ID)?.draft?.draftHistory).toHaveLength(
      180,
    );
  });

  it("rejects persisted snapshots that alter provenance or any frozen pick", () => {
    const metadataCorruption = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    if (metadataCorruption.source?.kind !== "historical-fixed") {
      throw new Error("Expected Fixed metadata.");
    }
    metadataCorruption.source.editablePickOveralls[0] = 1;
    expect(isValidFlockFixedDraft(metadataCorruption)).toBe(false);

    const frozenPickCorruption = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    frozenPickCorruption.draftHistory[0].player =
      frozenPickCorruption.availablePlayers[0];
    expect(() => assertValidFlockFixedDraft(frozenPickCorruption)).toThrow(
      /altered|disagree/i,
    );

    const pendingProjectionCorruption = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    const pending = Object.values(pendingProjectionCorruption.pendingKeepers)[0];
    (pending.player.defaultProjection.stats as Record<string, number>).__tamper =
      1;
    expect(() =>
      assertValidFlockFixedDraft(pendingProjectionCorruption),
    ).toThrow(/player .* altered/i);

    const injectedJynxziKeeper = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    const injectedPlayer = {
      ...injectedJynxziKeeper.availablePlayers[0],
      draftedByTeamId: JYNXZI_TEAM_ID,
    };
    injectedJynxziKeeper.availablePlayers =
      injectedJynxziKeeper.availablePlayers.filter(
        (player) => player.playerId !== injectedPlayer.playerId,
      );
    injectedJynxziKeeper.draftedPlayers.push(injectedPlayer);
    injectedJynxziKeeper.teams
      .find((team) => team.id === JYNXZI_TEAM_ID)!
      .roster.push(injectedPlayer);
    injectedJynxziKeeper.draftHistory.push({
      overallPick: JYNXZI_PICK_OVERALLS[1],
      round: 2,
      pickInRound: 8,
      teamId: JYNXZI_TEAM_ID,
      player: injectedPlayer,
      isKeeper: true,
    });
    expect(() =>
      assertValidFlockFixedDraft(injectedJynxziKeeper),
    ).toThrow(/Jynxzi cannot have a keeper/i);

    const coordinateCorruption = draftFlockFixedPlayer(
      createFlockFixedDraft(),
      createFlockFixedDraft().availablePlayers[0].playerId,
    );
    coordinateCorruption.draftHistory.find(
      (pick) => pick.teamId === JYNXZI_TEAM_ID,
    )!.round = 15;
    expect(() => assertValidFlockFixedDraft(coordinateCorruption)).toThrow(
      /moved coordinates/i,
    );

    const marketCorruption = draftFlockFixedPlayer(
      createFlockFixedDraft(),
      createFlockFixedDraft().availablePlayers[0].playerId,
    );
    marketCorruption.draftHistory.find(
      (pick) => pick.teamId === JYNXZI_TEAM_ID,
    )!.marketAdp = 999;
    expect(() => assertValidFlockFixedDraft(marketCorruption)).toThrow(
      /player data was altered/i,
    );
  });
});