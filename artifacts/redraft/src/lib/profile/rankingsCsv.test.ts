// CSV ranking-import parser invariants: header-flexible matching, rank-column
// re-sorting, quoted names, unmatched reporting, dedupe, and playerId columns.
import { describe, expect, it } from "vitest";
import { parseRankingsCsv, type BasePlayerRow } from "./rankingsCsv";

const POOL: BasePlayerRow[] = [
  { playerId: "p001", name: "Jahmyr Gibbs", position: "RB", nflTeam: "DET" },
  { playerId: "p002", name: "Bijan Robinson", position: "RB", nflTeam: "ATL" },
  { playerId: "p003", name: "Ja'Marr Chase", position: "WR", nflTeam: "CIN" },
  { playerId: "p004", name: "Puka Nacua", position: "WR", nflTeam: "LAR" },
  // Same normalized name, different position/team → disambiguation.
  { playerId: "p207", name: "Kyle Williams", position: "WR", nflTeam: "NE" },
  { playerId: "p999", name: "Kyle Williams", position: "RB", nflTeam: "KC" },
];

describe("parseRankingsCsv", () => {
  it("matches a name-only CSV in row order", () => {
    const csv = "name\nBijan Robinson\nJahmyr Gibbs\nPuka Nacua";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p002", "p001", "p004"]);
    expect(r.matched).toBe(3);
    expect(r.unmatched).toEqual([]);
  });

  it("sorts by a rank column when rows are out of order", () => {
    const csv = "rank,name\n3,Puka Nacua\n1,Jahmyr Gibbs\n2,Bijan Robinson";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p001", "p002", "p004"]);
  });

  it("handles quoted names containing commas and apostrophes", () => {
    // Header order is name,team; a quoted name protects the internal comma.
    const csv =
      'name,team\n"Chase, Ja\'Marr",CIN\nJahmyr Gibbs,DET';
    // "Chase, Ja'Marr" normalizes to "chasejamarr" which is NOT a pool name,
    // so use a straightforward quoted case that DOES match instead:
    const csv2 = 'name,team\n"Ja\'Marr Chase",CIN\n"Puka Nacua",LAR';
    const r = parseRankingsCsv(csv2, POOL);
    expect(r.orderedPlayerIds).toEqual(["p003", "p004"]);
    // First csv: the reordered name won't match, reported as unmatched.
    const r1 = parseRankingsCsv(csv, POOL);
    expect(r1.unmatched).toContain("Chase, Ja'Marr");
    expect(r1.orderedPlayerIds).toEqual(["p001"]);
  });

  it("reports unmatched names", () => {
    const csv = "name\nJahmyr Gibbs\nNobody McFakerson\nPuka Nacua";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p001", "p004"]);
    expect(r.unmatched).toEqual(["Nobody McFakerson"]);
  });

  it("dedupes rows keeping first occurrence", () => {
    const csv = "name\nBijan Robinson\nJahmyr Gibbs\nBijan Robinson";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p002", "p001"]);
    expect(r.matched).toBe(2);
  });

  it("accepts a playerId column", () => {
    const csv = "playerId,name\np004,ignored label\np001,also ignored";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p004", "p001"]);
  });

  it("accepts a raw playerId in a name/player cell", () => {
    const csv = "player\np003\nBijan Robinson";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p003", "p002"]);
  });

  it("disambiguates duplicate names by position/team", () => {
    const csv = "name,pos,team\nKyle Williams,RB,KC\nKyle Williams,WR,NE";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p999", "p207"]);
  });

  it("strips a BOM and tolerates CRLF endings", () => {
    const csv = "\uFEFFname\r\nJahmyr Gibbs\r\nPuka Nacua\r\n";
    const r = parseRankingsCsv(csv, POOL);
    expect(r.orderedPlayerIds).toEqual(["p001", "p004"]);
  });

  it("returns empty for header-only or missing name/id column", () => {
    expect(parseRankingsCsv("name", POOL).matched).toBe(0);
    expect(parseRankingsCsv("adp,team\n1,DET", POOL).matched).toBe(0);
  });
});
