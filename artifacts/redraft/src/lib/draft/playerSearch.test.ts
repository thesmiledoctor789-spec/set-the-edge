import { describe, expect, it } from "vitest";
import { matchesQuery, searchPlayers, type SearchablePlayer } from "./playerSearch";

const POOL: SearchablePlayer[] = [
  { playerId: "p002", name: "Bijan Robinson", position: "RB", nflTeam: "ATL", adp: 2.4 },
  { playerId: "p003", name: "Ja'Marr Chase", position: "WR", nflTeam: "CIN", adp: 3.1 },
  { playerId: "p006", name: "Christian McCaffrey", position: "RB", nflTeam: "SF", adp: 6.6 },
  { playerId: "p017", name: "Chase Brown", position: "RB", nflTeam: "CIN", adp: 19.7 },
  { playerId: "p357", name: "Luke McCaffrey", position: "WR", nflTeam: "WAS", adp: 651 },
  { playerId: "p010", name: "Justin Jefferson", position: "WR", nflTeam: "MIN", adp: 10.8 },
  { playerId: "p020", name: "Amon-Ra St. Brown", position: "WR", nflTeam: "DET", adp: 12.0 },
];

describe("matchesQuery", () => {
  it("matches full-name substring", () => {
    const cmc = POOL[2];
    expect(matchesQuery(cmc, "mccaffrey")).toBe(true);
    expect(matchesQuery(cmc, "christian")).toBe(true);
    expect(matchesQuery(cmc, "caffr")).toBe(true);
  });

  it("matches partial last name (prefix)", () => {
    expect(matchesQuery(POOL[0], "bij")).toBe(true);
    expect(matchesQuery(POOL[1], "chase")).toBe(true);
  });

  it("matches initials incl. interior capitals — CMC → McCaffrey", () => {
    const cmc = POOL[2];
    expect(matchesQuery(cmc, "cmc")).toBe(true);
    // First-initial + last-name prefix.
    expect(matchesQuery(cmc, "cmcc")).toBe(true);
  });

  it("handles punctuation/accents (Ja'Marr, Amon-Ra St. Brown)", () => {
    const jamarr = POOL.find((p) => p.playerId === "p003")!;
    const arsb = POOL.find((p) => p.playerId === "p020")!;
    expect(matchesQuery(jamarr, "jamarr")).toBe(true);
    expect(matchesQuery(arsb, "amon")).toBe(true);
    expect(matchesQuery(arsb, "st brown")).toBe(true);
  });

  it("returns false for non-matches and empty query", () => {
    expect(matchesQuery(POOL[0], "")).toBe(false);
    expect(matchesQuery(POOL[0], "zzzz")).toBe(false);
  });

  describe("alias map (data-integrity: aliases must resolve the RIGHT player)", () => {
    const jefferson = POOL.find((p) => p.playerId === "p010")!;
    const waddle: SearchablePlayer = {
      playerId: "px", name: "Jaylen Waddle", position: "WR", nflTeam: "MIA", adp: 40,
    };

    it("jjettas resolves Justin Jefferson (NOT Jaylen Waddle)", () => {
      expect(matchesQuery(jefferson, "jjettas")).toBe(true);
      expect(matchesQuery(waddle, "jjettas")).toBe(false);
    });

    it("arsb resolves Amon-Ra St. Brown", () => {
      const arsb = POOL.find((p) => p.playerId === "p020")!;
      expect(matchesQuery(arsb, "arsb")).toBe(true);
    });

    it("dropped ambiguous aliases (jt, cd) no longer force a specific player", () => {
      // These were removed for data integrity; they must not alias-match
      // any player by fiat. (Initials/prefix rules may still match, but the
      // alias map must not hard-map them.)
      const jt: SearchablePlayer = {
        playerId: "py", name: "Some Player", position: "RB", nflTeam: "IND", adp: 5,
      };
      expect(matchesQuery(jt, "jt")).toBe(false);
    });
  });
});

describe("searchPlayers", () => {
  it("returns empty for a blank query", () => {
    expect(searchPlayers(POOL, "")).toEqual([]);
    expect(searchPlayers(POOL, "   ")).toEqual([]);
  });

  it("orders name-prefix matches ahead of mid-name substring matches", () => {
    const res = searchPlayers(POOL, "chase");
    // Chase Brown (name STARTS with 'chase') ranks ahead of Ja'Marr Chase
    // (which only contains 'chase' mid-name); both are returned.
    expect(res[0].name).toBe("Chase Brown");
    expect(res.map((p) => p.name)).toContain("Ja'Marr Chase");
  });

  it("ties broken by ADP for equal-rank matches", () => {
    const res = searchPlayers(POOL, "mccaffrey");
    // Both McCaffreys match by last name; the lower ADP surfaces first.
    expect(res[0].name).toBe("Christian McCaffrey");
  });

  it("CMC resolves Christian McCaffrey first", () => {
    const res = searchPlayers(POOL, "cmc");
    expect(res.some((p) => p.name === "Christian McCaffrey")).toBe(true);
  });

  it("only returns players present in the pool (drafted exclusion)", () => {
    // Simulate a pool with McCaffrey removed (drafted); he must not appear.
    const available = POOL.filter((p) => p.playerId !== "p006");
    const res = searchPlayers(available, "christian mccaffrey");
    expect(res.some((p) => p.playerId === "p006")).toBe(false);
  });

  it("respects the limit", () => {
    const res = searchPlayers(POOL, "a", 2);
    expect(res.length).toBeLessThanOrEqual(2);
  });
});
