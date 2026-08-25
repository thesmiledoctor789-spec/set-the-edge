import { describe, expect, it } from "vitest";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { DST_PLAYERS, KICKER_PLAYERS } from "@/lib/draft/kdstSeed";
import { getAdpDataset } from "./marketRegistry";
import { parseYahooAdpCsv, resolveYahooAdp } from "./yahooAdp";

describe("built-in Yahoo ADP import", () => {
  it("reads only the Yahoo column and preserves missing values", () => {
    const rows = parseYahooAdpCsv();
    expect(rows).toHaveLength(382);
    expect(rows.find((row) => row.name === "Garrett Wilson")?.yahooAdp).toBe(49);
    expect(rows.find((row) => row.name === "Drake Maye")?.yahooAdp).toBe(46);
    expect(rows.find((row) => row.name === "Josh Allen")?.yahooAdp).toBe(20);
    expect(rows.find((row) => row.name === "Lamar Jackson")?.yahooAdp).toBe(37);
    expect(rows.find((row) => row.name === "Brock Purdy")?.yahooAdp).toBe(95);
    expect(
      rows.find((row) => row.name === "Patrick Mahomes II")?.yahooAdp,
    ).toBe(99);
    expect(rows.find((row) => row.name === "Bo Nix")?.yahooAdp).toBe(98);
    expect(rows.find((row) => row.name === "Dylan Sampson")?.yahooAdp).toBeNull();
  });

  it("maps canonical IDs without guessing ambiguous or unmatched names", () => {
    const result = resolveYahooAdp([
      ...MOCK_PLAYERS,
      ...KICKER_PLAYERS,
      ...DST_PLAYERS,
    ]);
    const byId = new Map(
      result.dataset.entries.map((entry) => [entry.playerId, entry.adp]),
    );
    expect(byId.get("p031")).toBe(49);
    expect(byId.get("p050")).toBe(46);
    expect(
      result.dataset.entries.find((entry) => entry.name.includes("Broncos"))
        ?.adp,
    ).toBe(101);
    expect(
      result.dataset.entries.find((entry) => entry.name.includes("Rams"))?.adp,
    ).toBe(87);
    expect(result.report.matchedCount).toBeGreaterThan(190);
    expect(result.report.unmatchedPlayers.length).toBeGreaterThan(0);
    expect(result.report.unmatchedCanonicalPlayers.length).toBeGreaterThan(0);
    expect(result.report.missingYahooAdp.length).toBeGreaterThan(0);
    expect(result.report.ambiguousPlayers).toEqual([]);
    expect(result.dataset.entries.some((entry) => entry.name === "Dylan Sampson")).toBe(false);
  });

  it("reports a canonical player absent from the CSV without inventing ADP", () => {
    const absent = {
      ...MOCK_PLAYERS[0],
      playerId: "canonical-absent-player",
      name: "Definitely Absent Player",
      nflTeam: "FA",
    };
    const result = resolveYahooAdp([absent]);

    expect(result.dataset.entries).toEqual([]);
    expect(result.report.unmatchedCanonicalPlayers).toEqual([
      {
        playerId: absent.playerId,
        name: absent.name,
        nflTeam: absent.nflTeam,
      },
    ]);
  });

  it("registers the snapshot only for its explicit Full PPR format", () => {
    expect(getAdpDataset("yahoo", "Full PPR")?.entries.length).toBeGreaterThan(190);
    expect(getAdpDataset("yahoo", "Half PPR")).toBeNull();
    expect(
      getAdpDataset("draftiqu", "Full PPR")?.entries.find(
        (entry) => entry.playerId === "p031",
      )?.adp,
    ).toBe(MOCK_PLAYERS.find((player) => player.playerId === "p031")?.adp);
  });
});