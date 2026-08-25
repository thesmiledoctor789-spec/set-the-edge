import { afterEach, describe, expect, it } from "vitest";
import { computeDraftGrade } from "@/lib/analysis/draftGrade";
import { draftPlayer } from "@/lib/draft/engine";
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
  isValidFlockFixedDraft,
  materializeFlockFixedDraft,
  undoFlockFixedPick,
} from "./fixedFlockLeague";
import {
  isExtraordinaryFlockTeUpgrade,
  isFlockFixedPositionEligible,
} from "./flockFixedRosterPolicy";

afterEach(() => deleteSavedLeague(FLOCK_FIXED_LEAGUE_ID));

function sourcePick(overall: number) {
  const pick = FLOCK_DRAFT.draftHistory.find(
    (candidate) => candidate.overallPick === overall,
  );
  if (!pick) throw new Error(`Missing source pick ${overall}.`);
  return pick;
}

function playerIds(draft: ReturnType<typeof createFlockFixedDraft>) {
  return draft.draftHistory.map((pick) => pick.player.playerId);
}

function expectCompleteCpuRosters(
  draft: ReturnType<typeof createFlockFixedDraft>,
) {
  for (const team of draft.teams.filter((candidate) => !candidate.isUserTeam)) {
    const counts = team.roster.reduce<Record<string, number>>((acc, player) => {
      const position = player.position.toUpperCase();
      acc[position] = (acc[position] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts.QB ?? 0).toBeGreaterThanOrEqual(1);
    expect(counts.RB ?? 0).toBeGreaterThanOrEqual(2);
    expect(counts.WR ?? 0).toBeGreaterThanOrEqual(2);
    expect(counts.TE ?? 0).toBeGreaterThanOrEqual(1);
    expect(counts.K ?? 0).toBe(1);
    expect(counts.DST ?? 0).toBe(1);
    expect(
      Math.max(0, (counts.RB ?? 0) - 2) +
        Math.max(0, (counts.WR ?? 0) - 2) +
        Math.max(0, (counts.TE ?? 0) - 1),
    ).toBeGreaterThanOrEqual(1);
    expect(counts.QB ?? 0).toBe(1);
    expect(counts.TE ?? 0).toBeLessThanOrEqual(2);
  }
}

describe("Flock League Fixed alternate timeline", () => {
  it("enforces Fixed one-off position caps without capping RB/WR FLEX depth", () => {
    const fixed = createFlockFixedDraft();
    const user = fixed.teams.find((team) => team.id === JYNXZI_TEAM_ID)!;
    const rostered = (position: string) =>
      fixed.availablePlayers.find((player) => player.position === position)!;
    const cappedTeam = {
      ...user,
      roster: [
        ...user.roster,
        { ...rostered("QB"), draftedByTeamId: user.id },
        { ...rostered("K"), draftedByTeamId: user.id },
        { ...rostered("DST"), draftedByTeamId: user.id },
        { ...rostered("TE"), draftedByTeamId: user.id },
        {
          ...fixed.availablePlayers.find(
            (player) =>
              player.position === "TE" &&
              player.playerId !== rostered("TE").playerId,
          )!,
          draftedByTeamId: user.id,
        },
      ],
    };

    expect(isFlockFixedPositionEligible(cappedTeam, "QB")).toBe(false);
    expect(isFlockFixedPositionEligible(cappedTeam, "K")).toBe(false);
    expect(isFlockFixedPositionEligible(cappedTeam, "DST")).toBe(false);
    expect(isFlockFixedPositionEligible(cappedTeam, "TE")).toBe(false);
    expect(isFlockFixedPositionEligible(cappedTeam, "TE", true)).toBe(true);
    const threeTeTeam = {
      ...cappedTeam,
      roster: [
        ...cappedTeam.roster,
        {
          ...fixed.availablePlayers.find(
            (player) =>
              player.position === "TE" &&
              !cappedTeam.roster.some(
                (rostered) => rostered.playerId === player.playerId,
              ),
          )!,
          draftedByTeamId: user.id,
        },
      ],
    };
    expect(isFlockFixedPositionEligible(threeTeTeam, "TE", true)).toBe(false);
    expect(isFlockFixedPositionEligible(cappedTeam, "RB")).toBe(true);
    expect(isFlockFixedPositionEligible(cappedTeam, "WR")).toBe(true);
    expect(
      isExtraordinaryFlockTeUpgrade({
        fantasyPoints: 250,
        marginalValue: 35,
        lineupRole: "upgrade",
      }),
    ).toBe(true);
    expect(
      isExtraordinaryFlockTeUpgrade({
        fantasyPoints: 250,
        marginalValue: 35,
        lineupRole: "depth",
      }),
    ).toBe(false);
  });

  it("keeps manual selection available even when a position is off the Fixed recommendation list", () => {
    const initial = createFlockFixedDraft();
    const qbs = [...initial.availablePlayers]
      .filter((player) => player.position === "QB")
      .sort((left, right) => left.adp - right.adp);
    const withQb = draftFlockFixedPlayer(initial, qbs[0].playerId);
    const secondQb = qbs.find((player) =>
      withQb.availablePlayers.some(
        (available) => available.playerId === player.playerId,
      ),
    )!;
    const manuallySelected = draftFlockFixedPlayer(withQb, secondQb.playerId);

    expect(fixedPickCount(manuallySelected)).toBe(2);
    expect(
      manuallySelected.teams
        .find((team) => team.id === JYNXZI_TEAM_ID)!
        .roster.filter((player) => player.position === "QB"),
    ).toHaveLength(2);
  });

  it("deep-copies the source and commits only history before Jynxzi's first decision", () => {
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
    expect(fixed.currentTeamOnClock).toBe(JYNXZI_TEAM_ID);
    expect(fixedPickCount(fixed)).toBe(0);
    expect(fixed.draftHistory).toHaveLength(4);
    expect(playerIds(fixed)).toEqual(
      FLOCK_DRAFT.draftHistory
        .slice(0, 4)
        .map((pick) => pick.player.playerId),
    );
    expect(materialized.draftHistory).toEqual(fixed.draftHistory);
    expect(fixed.pendingKeepers).toEqual({});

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

    const originalPlayer = FLOCK_DRAFT.draftedPlayers[0];
    const fixedPlayer = [...fixed.draftedPlayers, ...fixed.availablePlayers].find(
      (player) => player.playerId === originalPlayer.playerId,
    )!;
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

  it("evaluates the live pool and allows realistic opponent swaps and cascades", () => {
    const fixed = createFlockFixedDraft();
    const originalJynxziPick = sourcePick(JYNXZI_PICK_OVERALLS[0]);
    const next = draftFlockFixedPlayer(
      fixed,
      originalJynxziPick.player.playerId,
      {
        recommendationRank: 1,
        overallScore: 9.4,
        positiveFactors: ["value", "rosterFit"],
      },
    );

    expect(fixedPickCount(next)).toBe(1);
    expect(next.currentOverallPick).toBe(JYNXZI_PICK_OVERALLS[1]);
    expect(next.draftHistory).toHaveLength(JYNXZI_PICK_OVERALLS[1] - 1);
    const regenerated = next.draftHistory.filter(
      (pick) =>
        pick.overallPick > JYNXZI_PICK_OVERALLS[0] &&
        pick.overallPick < JYNXZI_PICK_OVERALLS[1],
    );
    expect(regenerated).toHaveLength(
      JYNXZI_PICK_OVERALLS[1] - JYNXZI_PICK_OVERALLS[0] - 1,
    );
    expect(
      regenerated.some(
        (pick) =>
          pick.player.playerId !==
          sourcePick(pick.overallPick).player.playerId,
      ),
    ).toBe(true);
    expect(playerIds(next)).toEqual(
      playerIds(
        draftFlockFixedPlayer(
          createFlockFixedDraft(),
          originalJynxziPick.player.playerId,
          {
            recommendationRank: 1,
            overallScore: 9.4,
            positiveFactors: ["value", "rosterFit"],
          },
        ),
      ),
    );
    expect(next.draftHistory.every((pick) => !pick.isKeeper)).toBe(true);
    expect(
      next.draftHistory.find(
        (pick) => pick.overallPick === JYNXZI_PICK_OVERALLS[0],
      )?.decisionSnapshot?.recommendationRank,
    ).toBe(1);
  });

  it("falls back to the existing simulator when Jynxzi takes a future stored pick", () => {
    const fixed = createFlockFixedDraft();
    const stolen = sourcePick(JYNXZI_PICK_OVERALLS[0] + 1).player;
    const next = draftFlockFixedPlayer(fixed, stolen.playerId);
    const repeated = draftFlockFixedPlayer(
      createFlockFixedDraft(),
      stolen.playerId,
    );
    const fallback = next.draftHistory.find(
      (pick) => pick.overallPick === JYNXZI_PICK_OVERALLS[0] + 1,
    )!;

    expect(fallback.player.playerId).not.toBe(stolen.playerId);
    expect(playerIds(next)).toEqual(playerIds(repeated));
    expect(
      next.draftHistory.filter(
        (pick) => pick.player.playerId === stolen.playerId,
      ),
    ).toHaveLength(1);
    expect(
      next.availablePlayers.some(
        (player) => player.playerId === fallback.player.playerId,
      ),
    ).toBe(false);
    expect(new Set(playerIds(next)).size).toBe(next.draftHistory.length);
    expect(
      next.draftHistory
        .filter(
          (pick) =>
            pick.overallPick > JYNXZI_PICK_OVERALLS[0] + 1 &&
            pick.overallPick < JYNXZI_PICK_OVERALLS[1],
        )
        .some(
          (pick) =>
            pick.player.playerId ===
            sourcePick(pick.overallPick).player.playerId,
        ),
    ).toBe(true);
  });

  it("undo removes the last Jynxzi branch and all generated picks after it", () => {
    const fixed = createFlockFixedDraft();
    const stolen = sourcePick(JYNXZI_PICK_OVERALLS[0] + 1).player;
    const firstBranch = draftFlockFixedPlayer(fixed, stolen.playerId);
    const generatedIds = firstBranch.draftHistory
      .slice(fixed.draftHistory.length)
      .map((pick) => pick.player.playerId);
    const undone = undoFlockFixedPick(firstBranch);

    expect(fixedPickCount(undone)).toBe(0);
    expect(undone.currentOverallPick).toBe(JYNXZI_PICK_OVERALLS[0]);
    expect(playerIds(undone)).toEqual(playerIds(fixed));
    for (const playerId of generatedIds) {
      expect(
        undone.availablePlayers.some(
          (player) => player.playerId === playerId,
        ),
      ).toBe(true);
    }

    const secondBranch = draftFlockFixedPlayer(
      firstBranch,
      firstBranch.availablePlayers[0].playerId,
    );
    const undoSecond = undoFlockFixedPick(secondBranch);
    expect(playerIds(undoSecond)).toEqual(playerIds(firstBranch));
    expect(undoSecond.currentOverallPick).toBe(JYNXZI_PICK_OVERALLS[1]);
  });

  it("completes a valid dynamic 12-team timeline without duplicates", () => {
    const before = JSON.stringify(FLOCK_DRAFT);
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
    expect(new Set(playerIds(fixed)).size).toBe(180);
    expect(
      fixed.draftHistory
        .filter((pick) => pick.teamId === JYNXZI_TEAM_ID)
        .map((pick) => pick.overallPick),
    ).toEqual(JYNXZI_PICK_OVERALLS);
    expect(
      fixed.draftHistory
        .filter((pick) => pick.teamId !== JYNXZI_TEAM_ID)
        .some(
          (pick) =>
            pick.player.playerId !==
            sourcePick(pick.overallPick).player.playerId,
        ),
    ).toBe(true);
    expectCompleteCpuRosters(fixed);
    expect(materializeFlockFixedDraft(fixed).draftHistory).toEqual(
      fixed.draftHistory,
    );
    expect(JSON.stringify(FLOCK_DRAFT)).toBe(before);
    expect(computeDraftGrade(fixed)).not.toBeNull();
    expect(computeDraftGrade(FLOCK_DRAFT)).not.toBeNull();
  });

  it("fills every CPU starter slot across a materially different user branch", () => {
    let fixed = createFlockFixedDraft();
    while (!fixed.draftComplete) {
      const userPickNumber = fixedPickCount(fixed);
      const preferredPosition = userPickNumber % 2 === 0 ? "WR" : "RB";
      const choice =
        [...fixed.availablePlayers]
          .filter((player) => player.position === preferredPosition)
          .sort(
            (left, right) =>
              left.adp - right.adp ||
              left.playerId.localeCompare(right.playerId),
          )[0] ?? fixed.availablePlayers[0];
      fixed = draftFlockFixedPlayer(fixed, choice.playerId);
    }

    expectCompleteCpuRosters(fixed);
    expect(new Set(playerIds(fixed)).size).toBe(180);
  });

  it("persists progress independently and restores the committed branch", () => {
    const fixed = createFlockFixedDraft();
    const progressed = draftFlockFixedPlayer(
      fixed,
      sourcePick(JYNXZI_PICK_OVERALLS[0] + 1).player.playerId,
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
    expect(restored && isValidFlockFixedDraft(restored)).toBe(true);
    expect(restored && playerIds(restored)).toEqual(playerIds(progressed));
    expect(getSavedLeague(FLOCK_LEAGUE_ID)?.draft?.draftHistory).toHaveLength(
      180,
    );
  });

  it("rejects corrupted, partial, duplicated, or keeper-based persisted timelines", () => {
    const metadataCorruption = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    if (metadataCorruption.source?.kind !== "historical-fixed") {
      throw new Error("Expected Fixed metadata.");
    }
    metadataCorruption.source.editablePickOveralls[0] = 1;
    expect(isValidFlockFixedDraft(metadataCorruption)).toBe(false);

    const stateCorruption = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    stateCorruption.availablePlayers[0].name = "Tampered";
    expect(() => assertValidFlockFixedDraft(stateCorruption)).toThrow(
      /state does not match/i,
    );

    const keeperCorruption = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    keeperCorruption.draftHistory[0].isKeeper = true;
    expect(() => assertValidFlockFixedDraft(keeperCorruption)).toThrow(
      /keeper/i,
    );

    const pendingKeeperCorruption = deserializeDraft(
      serializeDraft(createFlockFixedDraft()),
    )!;
    pendingKeeperCorruption.pendingKeepers[20] = {
      teamId: JYNXZI_TEAM_ID,
      player: pendingKeeperCorruption.availablePlayers[0],
    };
    expect(() => assertValidFlockFixedDraft(pendingKeeperCorruption)).toThrow(
      /cannot contain keepers/i,
    );

    const progressed = draftFlockFixedPlayer(
      createFlockFixedDraft(),
      sourcePick(JYNXZI_PICK_OVERALLS[0] + 1).player.playerId,
    );
    const coordinateCorruption = deserializeDraft(serializeDraft(progressed))!;
    coordinateCorruption.draftHistory[4].round = 15;
    expect(() => assertValidFlockFixedDraft(coordinateCorruption)).toThrow(
      /state does not match/i,
    );

    const marketCorruption = deserializeDraft(serializeDraft(progressed))!;
    marketCorruption.draftHistory[4].marketAdp = 999;
    expect(() => assertValidFlockFixedDraft(marketCorruption)).toThrow(
      /state does not match/i,
    );

    const stoppedOnOpponent = draftPlayer(
      createFlockFixedDraft(),
      sourcePick(JYNXZI_PICK_OVERALLS[0]).player.playerId,
    );
    expect(() => assertValidFlockFixedDraft(stoppedOnOpponent)).toThrow(
      /stopped before Jynxzi/i,
    );

    const duplicateCorruption = deserializeDraft(serializeDraft(progressed))!;
    duplicateCorruption.draftHistory[5].player =
      duplicateCorruption.draftHistory[4].player;
    expect(() => assertValidFlockFixedDraft(duplicateCorruption)).toThrow();
  });
});