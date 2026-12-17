import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  FLOCK_DRAFT,
  FLOCK_DRAFT_PICKS,
  FLOCK_LEAGUE_ID,
  FLOCK_YAHOO_ADP_REPORT,
  validateFlockFixture,
} from "./flockLeague";
import { HistoricalRosterLab } from "@/components/draft/HistoricalRosterLab";
import { SavedLeaguesList } from "@/components/league/SavedLeaguesList";
import {
  deleteSavedLeague,
  getActiveLeagueId,
  getSavedLeague,
  patchSavedLeague,
  saveLeague,
  setActiveLeagueId,
  updateSavedLeague,
} from "@/lib/league/leagueStore";
import { deserializeDraft, serializeDraft } from "@/lib/draft/serialization";
import { rosterSpotsPerTeam } from "@/lib/draft/models";
import { computeDraftGrade } from "@/lib/analysis/draftGrade";

afterEach(() => {
  cleanup();
  setActiveLeagueId(null);
});

describe("Flock League historical fixture", () => {
  it("contains one unique player at every pick from 1.01 through 15.12", () => {
    const report = validateFlockFixture();
    expect(report).toMatchObject({
      pickCount: 180,
      teamCount: 12,
      playerCount: 180,
      missingPicks: [],
      duplicatePicks: [],
      duplicatePlayers: [],
      unresolvedNames: ["15.11 - N. Schmidt"],
    });
    expect(FLOCK_DRAFT_PICKS[0]).toMatchObject({
      pickNumber: "1.01",
      teamName: "Sal Vetri",
      playerName: "Jahmyr Gibbs",
    });
    expect(FLOCK_DRAFT_PICKS.at(-1)).toMatchObject({
      pickNumber: "15.12",
      teamName: "Sammy & Danny",
      playerName: "Kayshon Boutte",
    });
  });

  it("preserves corrected screenshot coordinates instead of OCR guesses", () => {
    const byPick = new Map(
      FLOCK_DRAFT_PICKS.map((pick) => [pick.pickNumber, pick]),
    );
    expect(byPick.get("1.10")?.playerName).toBe("Chase Brown");
    expect(byPick.get("2.11")?.playerName).toBe("Jeremiyah Love");
    expect(byPick.get("2.10")?.playerName).toBe("Brock Bowers");
    expect(byPick.get("11.11")?.playerName).toBe("Patrick Mahomes II");
    expect(byPick.get("13.06")?.playerName).toBe("Malik Washington");
    expect(byPick.get("15.04")?.playerName).toBe("Kaytron Allen");
  });

  it("locks every ordered coordinate and source field with an independent digest", () => {
    const payload = FLOCK_DRAFT_PICKS.map((pick) =>
      [
        pick.pickNumber,
        pick.overallPick,
        pick.teamSlot,
        pick.teamName,
        pick.playerName,
        pick.position,
        pick.nflTeam,
      ].join("|"),
    ).join("\n");
    expect(createHash("sha256").update(payload).digest("hex")).toBe(
      "3ff0631c7a310fb4bb417c6e8afb4b71979f3e9f07a8d1e04d35bd65b7781950",
    );
  });

  it("builds a complete Yahoo draft with Jynxzi in slot 5", () => {
    expect(FLOCK_DRAFT.draftComplete).toBe(true);
    expect(FLOCK_DRAFT.draftHistory).toHaveLength(180);
    expect(FLOCK_DRAFT.draftedPlayers).toHaveLength(180);
    expect(FLOCK_DRAFT.source).toEqual({
      kind: "historical-import",
      provider: "yahoo",
      label: "Historical Draft · Imported from Yahoo screenshot",
    });
    expect(FLOCK_DRAFT.leagueSettings).toMatchObject({
      flexSlots: 1,
      kSlots: 1,
      defSlots: 1,
      benchSpots: 6,
    });
    expect(rosterSpotsPerTeam(FLOCK_DRAFT.leagueSettings)).toBe(15);
    expect(FLOCK_DRAFT.marketContext?.adp).toMatchObject({
      providerId: "yahoo",
      providerLabel: "Yahoo",
      format: "Full PPR",
    });
    const yahooByName = new Map(
      FLOCK_DRAFT.draftHistory.map((pick) => [
        pick.player.name,
        pick.marketAdp,
      ]),
    );
    expect(yahooByName.get("Garrett Wilson")).toBe(49);
    expect(yahooByName.get("Drake Maye")).toBe(46);
    expect(yahooByName.get("Josh Allen")).toBe(20);
    expect(yahooByName.get("Lamar Jackson")).toBe(37);
    expect(yahooByName.get("Brock Purdy")).toBe(95);
    expect(yahooByName.get("Patrick Mahomes II")).toBe(99);
    expect(yahooByName.get("Bo Nix")).toBe(98);
    expect(
      FLOCK_DRAFT.draftHistory.find(
        (pick) => pick.player.name === "Broncos D/ST",
      )?.marketAdp,
    ).toBe(101);
    expect(
      FLOCK_DRAFT.draftHistory.find(
        (pick) => pick.player.name === "Rams D/ST",
      )?.marketAdp,
    ).toBe(87);
    expect(FLOCK_YAHOO_ADP_REPORT.rowCount).toBe(382);
    expect(FLOCK_YAHOO_ADP_REPORT.matchedCount).toBeGreaterThan(190);
    expect(FLOCK_YAHOO_ADP_REPORT.unmatchedPlayers.length).toBeGreaterThan(0);

    const jynxzi = FLOCK_DRAFT.teams.find((team) => team.isUserTeam);
    expect(jynxzi?.draftSlot).toBe(5);
    expect(jynxzi?.name).toBe("Jynxzi");
    expect(jynxzi?.roster.map((player) => player.name)).toEqual([
      "Jaxon Smith-Njigba",
      "Drake London",
      "Javonte Williams",
      "Bhayshul Tuten",
      "Lamar Jackson",
      "Jonathon Brooks",
      "Josh Downs",
      "Stefon Diggs",
      "Matthew Golden",
      "Tank Bigsby",
      "Woody Marks",
      "Dallas Goedert",
      "Broncos D/ST",
      "Braelon Allen",
      "James Conner",
    ]);
    expect(FLOCK_DRAFT.teams.every((team) => team.roster.length === 15)).toBe(
      true,
    );
    expect(deserializeDraft(serializeDraft(FLOCK_DRAFT))?.source).toEqual(
      FLOCK_DRAFT.source,
    );
    const grade = computeDraftGrade(FLOCK_DRAFT)!;
    expect(grade.marketLabel).toBe("Yahoo market");
    expect(grade.marketPickCount + grade.marketMissingPickCount).toBe(15);
    expect(grade.marketTimingAudit.entries).toHaveLength(15);
    expect(
      grade.marketTimingAudit.entries.every(
        (entry) => entry.actualPick === entry.pick.overallPick,
      ),
    ).toBe(true);
  });

  it("survives user library state and rejects built-in mutation or deletion", () => {
    const userLeagueId = saveLeague({
      ...FLOCK_DRAFT.leagueSettings,
      name: "Fixture coexistence test",
    });
    try {
      const original = getSavedLeague(FLOCK_LEAGUE_ID);
      expect(original?.draft?.source?.provider).toBe("yahoo");

      patchSavedLeague(FLOCK_LEAGUE_ID, {
        league: { ...original!.league, name: "Tampered fixture" },
      });
      updateSavedLeague(FLOCK_LEAGUE_ID, {
        ...original!.league,
        name: "Tampered fixture again",
      });
      deleteSavedLeague(FLOCK_LEAGUE_ID);

      const afterMutations = getSavedLeague(FLOCK_LEAGUE_ID);
      expect(afterMutations?.league.name).toBe("Flock League");
      expect(afterMutations?.draft?.draftHistory).toHaveLength(180);
      expect(afterMutations?.draft?.source?.kind).toBe("historical-import");

      setActiveLeagueId(FLOCK_LEAGUE_ID);
      expect(getActiveLeagueId()).toBe(FLOCK_LEAGUE_ID);
    } finally {
      deleteSavedLeague(userLeagueId);
    }
  });
});

describe("Flock League historical UI", () => {
  it("shows the immutable imported league designation in the library", () => {
    const onOpen = vi.fn();
    render(<SavedLeaguesList onOpen={onOpen} />);
    expect(screen.getByText("Flock League")).toBeTruthy();
    expect(screen.getByTestId("historical-import-label").textContent).toContain(
      "Historical Draft",
    );
    expect(
      screen.queryByTestId(`delete-league-${FLOCK_LEAGUE_ID}`),
    ).toBeNull();
    fireEvent.click(screen.getByTestId(`open-league-${FLOCK_LEAGUE_ID}`));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("models a Jynxzi roster trade while retaining the original comparison", () => {
    render(<HistoricalRosterLab draft={FLOCK_DRAFT} />);
    const jynxzi = FLOCK_DRAFT.teams.find((team) => team.isUserTeam)!;
    const outgoing = jynxzi.roster.find(
      (player) => player.name === "James Conner",
    )!;
    const incoming = FLOCK_DRAFT.teams
      .find((team) => team.name === "Zoofuh Fan #1")!
      .roster.find((player) => player.name === "Ja'Marr Chase")!;

    fireEvent.change(screen.getByTestId("historical-outgoing-player"), {
      target: { value: outgoing.playerId },
    });
    fireEvent.change(screen.getByTestId("historical-incoming-player"), {
      target: { value: incoming.playerId },
    });
    fireEvent.click(screen.getByTestId("apply-historical-roster-move"));

    const moves = screen.getByTestId("historical-roster-moves");
    expect(moves.textContent).toContain("Ja'Marr Chase");
    expect(moves.textContent).toContain("James Conner");
    expect(screen.getByText("Original Jynxzi")).toBeTruthy();
    expect(screen.getByText("Scenario Jynxzi")).toBeTruthy();
    expect(screen.getByText("Compare all 12 teams")).toBeTruthy();
  });
});