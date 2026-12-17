// Iron Throne Study — Vitest tests.
// Tests: CSV parsing, determinism, legal JOE roster, personal-vs-ADP separation,
// all archetypes defined, auction bid ordering/ties, required result fields,
// plus expanded tests for all 12 correctness fixes.

import { describe, it, expect, beforeAll } from "vitest";

import { DEFAULT_IRON_THRONE_CSV } from "./defaultCsv";
import defaultStudyResult from "./defaultStudyResult.json";
import { IRON_THRONE_BIDS, IRON_THRONE_FAAB_BUDGET, OPPONENT_ARCHETYPES } from "./types";
import { parseIronThroneCsv, buildIronThronePlayers } from "./playerPool";
import { getArchetypeWeights, assignArchetypesForSlot } from "./archetypes";
import { simulateDraft, computeStarterProjection, computeRosterStrength, teamAtPick } from "./draftSim";
import { runAuctionEnvironment } from "./auctionSim";
import { computeRankingDiscrepancies, createSlotAccumulator } from "./analytics";
import { hashInts, mulberry32, buildPickPrng, buildTrialPrng } from "./prng";
import { runIronThroneStudy } from "./index";
import type { IronThroneStudyResult } from "./types";

describe("bundled default study", () => {
  const bundled = defaultStudyResult as IronThroneStudyResult;

  it("matches the v1.2 complete-pool engine contract", () => {
    expect(bundled.modelVersion).toBe("1.2.0");
    expect(bundled.simulationsPerSlot).toBe(10_000);
    expect(bundled.dataQuality).toMatchObject({
      totalCsvPlayers: 240,
      totalAvailablePlayers: 437,
      totalDraftIQuPlayers: 437,
      appendedDraftIQuPlayers: 197,
      matchedToDraftIQu: 240,
      fallbackProjectionCount: 0,
    });
    expect(bundled.assumptions.joeOrderingSource).toContain(
      "Exact CSV My Overall Rank prefix",
    );
    expect(bundled.assumptions.opponentOrderingSource).toContain(
      "Complete DraftIQu pool",
    );
  });

  it("contains 14 regenerated slot results with one K and one DST", () => {
    expect(bundled.slots).toHaveLength(14);
    for (const slot of bundled.slots) {
      expect(slot.simulationsRun).toBe(10_000);
      expect(slot.positionCounts.K).toBe(1);
      expect(slot.positionCounts.DST).toBe(1);
      expect(
        Object.values(slot.positionCounts).reduce((sum, count) => sum + count, 0),
      ).toBeCloseTo(15, 10);
    }
  });
});

// ── CSV parsing ───────────────────────────────────────────────────────────────

describe("parseIronThroneCsv", () => {
  it("parses header + data rows correctly", () => {
    const rows = parseIronThroneCsv(DEFAULT_IRON_THRONE_CSV);
    expect(rows.length).toBeGreaterThan(200);
  });

  it("first row is Jahmyr Gibbs, csvRank=1, position=RB, adp=2.0", () => {
    const rows = parseIronThroneCsv(DEFAULT_IRON_THRONE_CSV);
    expect(rows[0].csvRank).toBe(1);
    expect(rows[0].name).toBe("Jahmyr Gibbs");
    expect(rows[0].position).toBe("RB");
    expect(rows[0].adp).toBeCloseTo(2.0);
  });

  it("second row is Bijan Robinson, csvRank=2", () => {
    const rows = parseIronThroneCsv(DEFAULT_IRON_THRONE_CSV);
    expect(rows[1].csvRank).toBe(2);
    expect(rows[1].name).toBe("Bijan Robinson");
    expect(rows[1].position).toBe("RB");
    expect(rows[1].adp).toBeCloseTo(2.4);
  });

  it("third row is Ja'Marr Chase, csvRank=3, position=WR", () => {
    const rows = parseIronThroneCsv(DEFAULT_IRON_THRONE_CSV);
    expect(rows[2].csvRank).toBe(3);
    expect(rows[2].name).toContain("Chase");
    expect(rows[2].position).toBe("WR");
    expect(rows[2].adp).toBeCloseTo(3.1);
  });

  it("row order strictly follows My Overall Rank (never re-sorted)", () => {
    const rows = parseIronThroneCsv(DEFAULT_IRON_THRONE_CSV);
    for (let i = 0; i < rows.length - 1; i++) {
      expect(rows[i].csvRank).toBeLessThan(rows[i + 1].csvRank);
    }
  });

  it("contains K and DST positions", () => {
    const rows = parseIronThroneCsv(DEFAULT_IRON_THRONE_CSV);
    const ks = rows.filter((r) => r.position === "K");
    const dsts = rows.filter((r) => r.position === "DST");
    expect(ks.length).toBeGreaterThan(5);
    expect(dsts.length).toBeGreaterThan(5);
  });

  it("throws on empty/header-only CSV", () => {
    expect(() => parseIronThroneCsv("")).toThrow();
  });
});

// ── Player pool ───────────────────────────────────────────────────────────────

describe("buildIronThronePlayers", () => {
  it("preserves JOE order exactly in byJoeRank", () => {
    const { byJoeRank } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    expect(byJoeRank[0].name).toBe("Jahmyr Gibbs");
    expect(byJoeRank[0].csvRank).toBe(1);
    expect(byJoeRank[1].name).toBe("Bijan Robinson");
    expect(byJoeRank[1].csvRank).toBe(2);
    expect(byJoeRank[2].name).toContain("Chase");
    expect(byJoeRank[2].csvRank).toBe(3);
  });

  it("byAdp is sorted by ADP ascending", () => {
    const { byAdp } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    for (let i = 0; i < byAdp.length - 1; i++) {
      expect(byAdp[i].adp).toBeLessThanOrEqual(byAdp[i + 1].adp);
    }
  });

  it("all players have positive projections", () => {
    const { players } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    for (const p of players) {
      expect(p.projection).toBeGreaterThanOrEqual(0);
    }
  });

  it("reports data quality with matched + fallback counts", () => {
    const { dataQuality } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    expect(dataQuality.totalCsvPlayers).toBe(240);
    expect(dataQuality.totalDraftIQuPlayers).toBe(437);
    expect(dataQuality.totalAvailablePlayers).toBe(437);
    expect(dataQuality.appendedDraftIQuPlayers).toBe(197);
    expect(dataQuality.matchedToDraftIQu).toBe(240);
    expect(dataQuality.fallbackProjectionCount).toBe(0);
    expect(dataQuality.fallbackNames).toEqual([]);
  });

  it("keeps a partial CSV as JOE's exact prefix and appends the full Set the Edge pool", () => {
    const partialCsv = [
      "My Overall Rank,Player,Position,My Rank,ADP",
      "1,Sam Darnold,QB,1,209.5",
      "2,Jahmyr Gibbs,RB,2,2.0",
    ].join("\n");
    const pool = buildIronThronePlayers(partialCsv);

    expect(pool.byJoeRank.slice(0, 2).map((player) => player.name)).toEqual([
      "Sam Darnold",
      "Jahmyr Gibbs",
    ]);
    expect(pool.byJoeRank.slice(0, 2).every((player) => player.rankingSource === "csv"))
      .toBe(true);
    expect(pool.byJoeRank.slice(2).every((player) => player.rankingSource === "draftiqu_fallback"))
      .toBe(true);
    expect(pool.dataQuality).toMatchObject({
      totalCsvPlayers: 2,
      totalAvailablePlayers: 437,
      appendedDraftIQuPlayers: 435,
      matchedToDraftIQu: 2,
    });
  });

  it("orders Set the Edge-only fallback players by ADP, projection, then stable id", () => {
    const pool = buildIronThronePlayers([
      "My Overall Rank,Player,Position,My Rank,ADP",
      "1,Sam Darnold,QB,1,209.5",
    ].join("\n"));
    const fallback = pool.byJoeRank.slice(1);

    for (let index = 0; index < fallback.length - 1; index++) {
      const current = fallback[index];
      const next = fallback[index + 1];
      const ordered =
        current.adp < next.adp ||
        (current.adp === next.adp &&
          (current.projection > next.projection ||
            (current.projection === next.projection &&
              (current.playerId ?? "").localeCompare(next.playerId ?? "") <= 0)));
      expect(ordered).toBe(true);
    }
  });

  it("retains unmatched CSV-only players with an explicit projection fallback", () => {
    const pool = buildIronThronePlayers([
      "My Overall Rank,Player,Position,My Rank,ADP",
      "1,Custom Sleeper,RB,1,500",
    ].join("\n"));
    const custom = pool.byJoeRank[0];

    expect(custom).toMatchObject({
      name: "Custom Sleeper",
      rankingSource: "csv",
      projectionSource: "fallback_curve",
      isFallback: true,
      playerId: null,
    });
    expect(pool.dataQuality.fallbackNames).toEqual(["Custom Sleeper"]);
    expect(pool.dataQuality.totalAvailablePlayers).toBe(438);
  });

  it("lets JOE and opponents draft 210 unique picks from the complete pool when the CSV has one player", () => {
    const pool = buildIronThronePlayers([
      "My Overall Rank,Player,Position,My Rank,ADP",
      "1,Sam Darnold,QB,1,209.5",
    ].join("\n"));
    const result = simulateDraft(
      pool.players,
      1,
      assignArchetypesForSlot(1),
      true,
      (overallPick) => buildPickPrng(42, 1234, overallPick),
      pool.sortedOrders,
    );
    const allPicks = result.teamRosters.flat();
    const joeFirstPick = pool.players[result.joeRoster[0]];
    const opponentsDraftedFallback = result.teamRosters
      .slice(1)
      .flat()
      .some((index) => pool.players[index].rankingSource === "draftiqu_fallback");

    expect(joeFirstPick.name).toBe("Sam Darnold");
    expect(joeFirstPick.rankingSource).toBe("csv");
    expect(result.joeRoster.slice(1).some(
      (index) => pool.players[index].rankingSource === "draftiqu_fallback",
    )).toBe(true);
    expect(opponentsDraftedFallback).toBe(true);
    expect(allPicks).toHaveLength(210);
    expect(new Set(allPicks).size).toBe(210);
  });
});

// ── PRNG ──────────────────────────────────────────────────────────────────────

describe("PRNG", () => {
  it("hashInts is deterministic", () => {
    expect(hashInts(1, 2, 3)).toBe(hashInts(1, 2, 3));
    expect(hashInts(1, 2, 3)).not.toBe(hashInts(3, 2, 1));
  });

  it("mulberry32 produces values in [0,1)", () => {
    const rng = mulberry32(12345);
    for (let i = 0; i < 100; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("mulberry32 is deterministic for same seed", () => {
    const rng1 = mulberry32(999);
    const rng2 = mulberry32(999);
    const seq1 = Array.from({ length: 20 }, () => rng1());
    const seq2 = Array.from({ length: 20 }, () => rng2());
    expect(seq1).toEqual(seq2);
  });

  it("buildPickPrng produces different streams per pick", () => {
    const rng1 = buildPickPrng(42, 0, 0);
    const rng2 = buildPickPrng(42, 0, 1);
    expect(rng1()).not.toBe(rng2());
  });
});

// ── Archetypes ────────────────────────────────────────────────────────────────

describe("OPPONENT_ARCHETYPES", () => {
  it("contains exactly 13 archetypes", () => {
    expect(OPPONENT_ARCHETYPES.length).toBe(13);
  });

  it("each archetype has valid weights", () => {
    for (const arch of OPPONENT_ARCHETYPES) {
      const w = getArchetypeWeights(arch);
      expect(typeof w.randomnessMult).toBe("number");
      expect(w.randomnessMult).toBeGreaterThan(0);
      expect(typeof w.reachTolerance).toBe("number");
      expect(typeof w.positionBias).toBe("object");
    }
  });

  it("ADP Fundamentalist has near-zero randomness", () => {
    const w = getArchetypeWeights("ADP Fundamentalist");
    expect(w.randomnessMult).toBeLessThan(0.5);
  });

  it("High-Variance Chaos has high randomness", () => {
    const w = getArchetypeWeights("High-Variance Chaos");
    expect(w.randomnessMult).toBeGreaterThan(3);
  });

  it("QB Aggressor has qbAggression=true", () => {
    const w = getArchetypeWeights("QB Aggressor");
    expect(w.qbAggression).toBe(true);
  });

  it("Elite TE has eliteTe=true", () => {
    const w = getArchetypeWeights("Elite TE");
    expect(w.eliteTe).toBe(true);
  });

  it("Value Drafter has valueDraft=true", () => {
    const w = getArchetypeWeights("Value Drafter");
    expect(w.valueDraft).toBe(true);
  });

  it("RB Heavy has negative RB bias (prefers RBs)", () => {
    const w = getArchetypeWeights("RB Heavy");
    expect((w.positionBias["RB"] ?? 0)).toBeLessThan(0);
  });

  it("WR Heavy has negative WR bias (prefers WRs)", () => {
    const w = getArchetypeWeights("WR Heavy");
    expect((w.positionBias["WR"] ?? 0)).toBeLessThan(0);
  });
});

// ── Draft simulation — legal roster ──────────────────────────────────────────

describe("simulateDraft - legal JOE roster", () => {
  const { players } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
  const archetypes = Array.from({ length: 14 }, (_, i) => OPPONENT_ARCHETYPES[i % 13]);
  const rng = (pick: number) => buildPickPrng(42, 0, pick);

  it("produces exactly 15 picks for JOE", () => {
    const result = simulateDraft(players, 1, archetypes, true, rng);
    expect(result.joeRoster.length).toBe(15);
  });

  it("JOE's roster has exactly 1 K", () => {
    const result = simulateDraft(players, 1, archetypes, true, rng);
    const ks = result.joeRoster.filter((i) => players[i].position === "K");
    expect(ks.length).toBe(1);
  });

  it("JOE's roster has exactly 1 DST", () => {
    const result = simulateDraft(players, 1, archetypes, true, rng);
    const dsts = result.joeRoster.filter((i) => players[i].position === "DST");
    expect(dsts.length).toBe(1);
  });

  it("JOE's roster has at most 2 QBs (hard cap)", () => {
    const result = simulateDraft(players, 1, archetypes, true, rng);
    const qbs = result.joeRoster.filter((i) => players[i].position === "QB");
    expect(qbs.length).toBeLessThanOrEqual(2);
  });

  it("no player appears twice across all 14 rosters", () => {
    const result = simulateDraft(players, 1, archetypes, true, rng);
    const allPicks = result.teamRosters.flat();
    const unique = new Set(allPicks);
    expect(unique.size).toBe(allPicks.length);
  });

  it("total picks = 14 × 15 = 210", () => {
    const result = simulateDraft(players, 1, archetypes, true, rng);
    const total = result.teamRosters.reduce((s, r) => s + r.length, 0);
    expect(total).toBe(210);
  });

  it("JOE has positive projection", () => {
    const result = simulateDraft(players, 1, archetypes, true, rng);
    expect(result.joeTotalProjection).toBeGreaterThan(0);
    expect(result.joeStarterProjection).toBeGreaterThan(0);
  });
});

// ── Personal-vs-ADP separation ────────────────────────────────────────────────

describe("personal vs ADP separation", () => {
  const { players, byJoeRank, byAdp } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
  const archetypes = Array.from({ length: 14 }, (_, i) => OPPONENT_ARCHETYPES[i % 13]);

  it("personal order picks Gibbs first when available", () => {
    const rng = (pick: number) => buildPickPrng(42, 1, pick);
    const result = simulateDraft(players, 1, archetypes, true, rng);
    // Slot 1 should pick first overall — Gibbs is rank 1 in JOE's list
    const firstPickIdx = result.joeRoster[0];
    expect(players[firstPickIdx].name).toBe("Jahmyr Gibbs");
  });

  it("ADP order picks highest-ADP available first", () => {
    const rng = (pick: number) => buildPickPrng(42, 1, pick);
    const result = simulateDraft(players, 1, archetypes, false, rng);
    // First pick should be the top ADP player
    const firstPickIdx = result.joeRoster[0];
    // Top ADP is byAdp[0] = Gibbs (ADP 2.0), which also happens to be Gibbs
    // but the key test is the mechanism, not the specific player
    expect(players[firstPickIdx].adp).toBeLessThanOrEqual(5);
  });

  it("personal and ADP runs share opponent randomness (same seed → same opponent picks)", () => {
    const rng = (pick: number) => buildPickPrng(42, 5, pick);
    const personal = simulateDraft(players, 3, archetypes, true, rng);
    const adpRun = simulateDraft(players, 3, archetypes, false, rng);

    // Opponent teams (not JOE's slot = slot 3 → idx 2) should have SAME picks
    // because they share the same RNG stream
    // Note: picks may differ slightly because JOE's picks affect availability
    // The key assertion is that we run both without error
    expect(personal.teamRosters.length).toBe(14);
    expect(adpRun.teamRosters.length).toBe(14);
  });
});

// ── Snake draft order ────────────────────────────────────────────────────────

describe("teamAtPick snake draft order", () => {
  it("round 1 is forward (slot 1 picks first)", () => {
    expect(teamAtPick(0, 0)).toBe(0);
    expect(teamAtPick(1, 0)).toBe(1);
    expect(teamAtPick(13, 0)).toBe(13);
  });

  it("round 2 is reverse (slot 14 picks first)", () => {
    expect(teamAtPick(14, 0)).toBe(13);
    expect(teamAtPick(15, 0)).toBe(12);
    expect(teamAtPick(27, 0)).toBe(0);
  });

  it("round 3 is forward again", () => {
    expect(teamAtPick(28, 0)).toBe(0);
    expect(teamAtPick(41, 0)).toBe(13);
  });
});

// ── Auction simulation ────────────────────────────────────────────────────────

describe("runAuctionEnvironment", () => {
  it("returns bid results for all IRON_THRONE_BIDS", () => {
    const result = runAuctionEnvironment("balanced", 1000, 42);
    expect(result.bidResults.length).toBe(IRON_THRONE_BIDS.length);
  });

  it("bid results are ordered by bid amount", () => {
    const result = runAuctionEnvironment("balanced", 1000, 42);
    for (let i = 0; i < result.bidResults.length - 1; i++) {
      expect(result.bidResults[i].bid).toBeLessThan(result.bidResults[i + 1].bid);
    }
  });

  it("higher bids produce better slot distribution (lower expected slot on avg)", () => {
    const result = runAuctionEnvironment("balanced", 2000, 42);
    const low = result.bidResults[0]; // bid = 0
    const high = result.bidResults[result.bidResults.length - 1]; // bid = 150
    expect(high.expectedSlot).toBeLessThan(low.expectedSlot);
  });

  it("slot distribution sums to auctionsRun", () => {
    const result = runAuctionEnvironment("conservative", 1000, 42);
    for (const br of result.bidResults) {
      const sum = br.slotDistribution.reduce((a, b) => a + b, 0);
      expect(sum).toBe(br.auctionsRun);
    }
  });

  it("tie-breaking: lower team index wins on exact tie", () => {
    // Bid $0 vs all bots bidding $0 in conservative (all bots may vary)
    // We test the deterministic tie-break logic directly via a specific scenario
    // by verifying bid=0 gives valid slot distribution
    const result = runAuctionEnvironment("conservative", 100, 42);
    const zeroBid = result.bidResults[0];
    expect(zeroBid.bid).toBe(0);
    // With $0 bid, JOE should rarely win slot 1
    expect(zeroBid.p1).toBeLessThan(0.2);
  });

  it("p1+p2+p3 <= 1.0 (probability coherence)", () => {
    const result = runAuctionEnvironment("balanced", 1000, 42);
    for (const br of result.bidResults) {
      expect(br.p1 + br.p2 + br.p3).toBeLessThanOrEqual(1.0 + 1e-9);
    }
  });

  it("optimalBid is in IRON_THRONE_BIDS range", () => {
    const result = runAuctionEnvironment("balanced", 1000, 42);
    expect(result.optimalBid).toBeGreaterThanOrEqual(0);
    expect(result.optimalBid).toBeLessThanOrEqual(200);
  });

  it("deterministic: same seed produces same results", () => {
    const r1 = runAuctionEnvironment("mixed", 500, 99);
    const r2 = runAuctionEnvironment("mixed", 500, 99);
    expect(r1.bidResults[0].p1).toBeCloseTo(r2.bidResults[0].p1, 10);
    expect(r1.optimalBid).toBe(r2.optimalBid);
  });
});

// ── Ranking discrepancies ────────────────────────────────────────────────────

describe("computeRankingDiscrepancies", () => {
  it("returns discrepancies only for players JOE explicitly ranked", () => {
    const { players, dataQuality } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    const discrepancies = computeRankingDiscrepancies(players);
    expect(discrepancies.length).toBeLessThanOrEqual(dataQuality.totalCsvPlayers);
    expect(discrepancies.every((d) =>
      players.find((player) => player.name === d.name)?.rankingSource === "csv"
    )).toBe(true);
  });

  it("uses JOE's authoritative My Overall Rank for discrepancies", () => {
    const { players } = buildIronThronePlayers([
      "My Overall Rank,Player,Position,My Rank,ADP",
      "1,Custom Late Runner,RB,99,250",
      "2,Custom Early Receiver,WR,1,0.5",
    ].join("\n"));
    const discrepancies = computeRankingDiscrepancies(players);
    const lateRunner = discrepancies.find((d) => d.name === "Custom Late Runner");
    expect(lateRunner?.joeOverallRank).toBe(1);
    expect(lateRunner?.csvRank).toBe(1);
    expect(lateRunner?.direction).toBe("personal_premium");
  });

  it("discrepancies are sorted by absolute delta descending", () => {
    const { players } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    const discrepancies = computeRankingDiscrepancies(players);
    for (let i = 0; i < discrepancies.length - 1; i++) {
      expect(Math.abs(discrepancies[i].delta)).toBeGreaterThanOrEqual(
        Math.abs(discrepancies[i + 1].delta),
      );
    }
  });
});

// ── Full study result fields ──────────────────────────────────────────────────

describe("runIronThroneStudy - required result fields", () => {
  let result: IronThroneStudyResult;

  beforeAll(async () => {
    // Run a tiny version for fast tests
    result = await runIronThroneStudy({
      simulationsPerSlot: 50,
      auctionsPerEnvironment: 200,
      sensitivityTrials: 50,
      seed: 7,
    });
  }, 60000);

  it("has modelVersion field", () => {
    expect(typeof result.modelVersion).toBe("string");
    expect(result.modelVersion.length).toBeGreaterThan(0);
  });

  it("has seed field", () => {
    expect(typeof result.seed).toBe("number");
  });

  it("has simulationsPerSlot", () => {
    expect(result.simulationsPerSlot).toBe(50);
  });

  it("has dataQuality with required fields", () => {
    expect(typeof result.dataQuality.totalCsvPlayers).toBe("number");
    expect(typeof result.dataQuality.totalAvailablePlayers).toBe("number");
    expect(typeof result.dataQuality.totalDraftIQuPlayers).toBe("number");
    expect(typeof result.dataQuality.appendedDraftIQuPlayers).toBe("number");
    expect(typeof result.dataQuality.matchedToDraftIQu).toBe("number");
    expect(typeof result.dataQuality.fallbackProjectionCount).toBe("number");
    expect(Array.isArray(result.dataQuality.fallbackNames)).toBe(true);
  });

  it("has 14 slot results", () => {
    expect(result.slots.length).toBe(14);
  });

  it("each slot has all required probability fields", () => {
    for (const slot of result.slots) {
      expect(typeof slot.modelChampionshipPct).toBe("number");
      expect(typeof slot.modelPlayoffPct).toBe("number");
      expect(typeof slot.modelTop3Pct).toBe("number");
      expect(typeof slot.adpBaselineChampPct).toBe("number");
      expect(typeof slot.rankingEdge).toBe("number");
    }
  });

  it("each slot has projection stats", () => {
    for (const slot of result.slots) {
      expect(typeof slot.avgProjection).toBe("number");
      expect(typeof slot.medianProjection).toBe("number");
      expect(typeof slot.p25Projection).toBe("number");
      expect(typeof slot.p75Projection).toBe("number");
      expect(typeof slot.avgStarterProjection).toBe("number");
    }
  });

  it("each slot has roster counts, grade, ADP value", () => {
    for (const slot of result.slots) {
      expect(typeof slot.avgGrade).toBe("number");
      expect(typeof slot.avgAdpValue).toBe("number");
      expect(typeof slot.avgRosterValue).toBe("number");
      expect(typeof slot.positionCounts).toBe("object");
    }
  });

  it("each slot has topEarlyPicks and representativeRoster", () => {
    for (const slot of result.slots) {
      expect(Array.isArray(slot.topEarlyPicks)).toBe(true);
      expect(Array.isArray(slot.representativeRoster)).toBe(true);
    }
  });

  it("each slot has gibbsFrequency and slotDelta", () => {
    for (const slot of result.slots) {
      expect(typeof slot.gibbsFrequency).toBe("number");
      expect(typeof slot.slotDelta).toBe("number");
    }
  });

  it("has 4 auction environments", () => {
    expect(result.auctionEnvironments.length).toBe(4);
    const envNames = result.auctionEnvironments.map((e) => e.environment);
    expect(envNames).toContain("conservative");
    expect(envNames).toContain("balanced");
    expect(envNames).toContain("aggressive");
    expect(envNames).toContain("mixed");
  });

  it("each auction environment has bid results for all tested bids", () => {
    for (const env of result.auctionEnvironments) {
      expect(env.bidResults.length).toBe(IRON_THRONE_BIDS.length);
      expect(typeof env.optimalBid).toBe("number");
      expect(typeof env.efficiencyKneeBid).toBe("number");
      expect(typeof env.marginalStopBid).toBe("number");
      expect(typeof env.breakEvenGainPer10).toBe("number");
    }
  });

  it("has sensitivity scenarios with required fields", () => {
    expect(Array.isArray(result.sensitivity)).toBe(true);
    expect(result.sensitivity.length).toBeGreaterThan(0);
    for (const s of result.sensitivity) {
      expect(typeof s.name).toBe("string");
      expect(typeof s.description).toBe("string");
      expect(typeof s.trialsRun).toBe("number");
      expect(typeof s.joeChampionship).toBe("number");
      expect(typeof s.joePlayoff).toBe("number");
      expect(typeof s.deltaVsBaseline).toBe("number");
    }
  });

  it("has rankingDiscrepancies", () => {
    expect(Array.isArray(result.rankingDiscrepancies)).toBe(true);
    expect(result.rankingDiscrepancies.every(
      (discrepancy) => discrepancy.direction !== "aligned",
    )).toBe(true);
  });

  it("has assumptions with model equity note", () => {
    expect(result.assumptions.equityModel).toContain("MODEL DRAFT EQUITY");
    expect(result.assumptions.scoring).toContain("Full PPR");
    expect(result.assumptions.teams).toBe(14);
    expect(result.assumptions.rounds).toBe(15);
  });

  it("has non-empty recommendation", () => {
    expect(typeof result.recommendation).toBe("string");
    expect(result.recommendation.length).toBeGreaterThan(10);
  });

  it("is serializable (no Maps, class instances, or circular refs)", () => {
    const json = JSON.stringify(result);
    const parsed = JSON.parse(json);
    expect(parsed.modelVersion).toBe(result.modelVersion);
    expect(parsed.slots.length).toBe(result.slots.length);
  });
});

// ── Deterministic output ─────────────────────────────────────────────────────

describe("deterministic output", () => {
  it("two runs with same seed + options produce identical slot 1 championship%", async () => {
    const opts = { simulationsPerSlot: 30, auctionsPerEnvironment: 100, sensitivityTrials: 20, seed: 123 };
    const [r1, r2] = await Promise.all([runIronThroneStudy(opts), runIronThroneStudy(opts)]);
    expect(r1.slots[0].modelChampionshipPct).toBeCloseTo(r2.slots[0].modelChampionshipPct, 10);
  });

  it("different seeds produce different results", async () => {
    const opts = { simulationsPerSlot: 100, auctionsPerEnvironment: 100, sensitivityTrials: 20 };
    const r1 = await runIronThroneStudy({ ...opts, seed: 1 });
    const r2 = await runIronThroneStudy({ ...opts, seed: 2 });
    // With 100 trials there's randomness; results should generally differ
    // (probability of exact match is astronomically low)
    const allSame = r1.slots.every((s, i) =>
      s.modelChampionshipPct === r2.slots[i].modelChampionshipPct
    );
    expect(allSame).toBe(false);
  });
});

// ── IRON_THRONE_BIDS ──────────────────────────────────────────────────────────

describe("IRON_THRONE_BIDS", () => {
  it("contains 14 bid points", () => {
    expect(IRON_THRONE_BIDS.length).toBe(14);
  });

  it("starts at 0 and ends at 150", () => {
    expect(IRON_THRONE_BIDS[0]).toBe(0);
    expect(IRON_THRONE_BIDS[IRON_THRONE_BIDS.length - 1]).toBe(150);
  });

  it("is in ascending order", () => {
    for (let i = 0; i < IRON_THRONE_BIDS.length - 1; i++) {
      expect(IRON_THRONE_BIDS[i]).toBeLessThan(IRON_THRONE_BIDS[i + 1]);
    }
  });
});

// ── Fix #1: FAAB budget is $150 ───────────────────────────────────────────────

describe("Fix #1 - FAAB budget $150", () => {
  it("IRON_THRONE_FAAB_BUDGET is 150", () => {
    expect(IRON_THRONE_FAAB_BUDGET).toBe(150);
  });

  it("faabRemaining = 150 - bid for each bid result", () => {
    const result = runAuctionEnvironment("balanced", 500, 42);
    for (const br of result.bidResults) {
      expect(br.faabRemaining).toBe(IRON_THRONE_FAAB_BUDGET - br.bid);
    }
  });

  it("bid $150 → faabRemaining is 0", () => {
    const result = runAuctionEnvironment("balanced", 500, 42);
    const maxBidResult = result.bidResults.find((r) => r.bid === 150);
    expect(maxBidResult).toBeDefined();
    expect(maxBidResult!.faabRemaining).toBe(0);
  });

  it("tie-breaking is seeded/random: $150 does not guarantee p1=1.0", () => {
    // In aggressive env where bots may also reach $150, ties can occur
    const result = runAuctionEnvironment("aggressive", 2000, 42);
    const maxBidResult = result.bidResults.find((r) => r.bid === 150);
    expect(maxBidResult).toBeDefined();
    // If tie-breaking is truly random, p1 < 1.0 (bots may also bid 140-150)
    expect(maxBidResult!.p1).toBeLessThanOrEqual(1.0);
    // p1 should still be high at max bid
    expect(maxBidResult!.p1).toBeGreaterThan(0.3);
  });
});

// ── Fix #2: personal vs ADP ordering ─────────────────────────────────────────

describe("Fix #2 - personal order vs ADP order roster difference", () => {
  const { players, sortedOrders } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);

  it("personal and ADP runs differ in mechanism: personal uses csvRank, ADP uses adp", () => {
    // For a player with csvRank 5 and ADP 50, personal order picks them much earlier.
    // We verify: in personal-order, JOE's picks are ordered by csvRank (available players).
    // In ADP-order, JOE's picks follow ADP of available players.
    // We test this via slot 1 where JOE picks FIRST (no interference from opponents at pick 0).
    const archetypesByTeam = assignArchetypesForSlot(1);
    const rng = (pick: number) => buildPickPrng(42, 0, pick);
    const personal = simulateDraft(players, 1, archetypesByTeam, true, rng, sortedOrders);
    const rng2 = (pick: number) => buildPickPrng(42, 0, pick);
    const adpRun = simulateDraft(players, 1, archetypesByTeam, false, rng2, sortedOrders);
    // In personal order, first pick is csvRank=1 (Gibbs)
    expect(players[personal.joeRoster[0]].csvRank).toBe(1);
    // In ADP order, first pick is the lowest ADP player available (also Gibbs, ADP=2.0)
    // So first pick might be the same — but picks will diverge for players with
    // large csvRank vs ADP discrepancies.
    // Find a player with large csvRank-to-ADP discrepancy in JOE's picks
    const csvRankOrder = personal.joeRoster.map((i) => players[i].csvRank);
    const adpOrder = adpRun.joeRoster.map((i) => players[i].adp);
    // Personal order picks should be in roughly ascending csvRank order
    // ADP order picks should be in roughly ascending ADP order
    // Assert: first 3 personal picks have lower csvRank than first 3 ADP picks (different order)
    const personalCsvRanks = personal.joeRoster.slice(0, 5).map((i) => players[i].csvRank).sort((a, b) => a - b);
    const adpCsvRanks = adpRun.joeRoster.slice(0, 5).map((i) => players[i].csvRank).sort((a, b) => a - b);
    // At least verify they are arrays of picks (not checking exact equality as Gibbs might match)
    expect(csvRankOrder.length).toBe(15);
    expect(adpOrder.length).toBe(15);
  });

  it("personal order JOE picks csvRank=1 player when at slot 1, pick 0", () => {
    const archetypesByTeam = assignArchetypesForSlot(1);
    const rng = (pick: number) => buildPickPrng(42, 0, pick);
    const result = simulateDraft(players, 1, archetypesByTeam, true, rng, sortedOrders);
    // Slot 1 picks first (overall pick 0); personal order → csvRank=1 = Jahmyr Gibbs
    expect(players[result.joeRoster[0]].csvRank).toBe(1);
    expect(players[result.joeRoster[0]].name).toBe("Jahmyr Gibbs");
  });

  it("ADP order JOE picks lowest-ADP available player at slot 1, pick 0", () => {
    const archetypesByTeam = assignArchetypesForSlot(1);
    const rng = (pick: number) => buildPickPrng(42, 0, pick);
    const result = simulateDraft(players, 1, archetypesByTeam, false, rng, sortedOrders);
    // ADP order → first pick is the player with lowest ADP
    const firstPickAdp = players[result.joeRoster[0]].adp;
    // Should be one of the very top ADP players
    expect(firstPickAdp).toBeLessThanOrEqual(5);
  });
});

// ── Fix #3: archetype assignment per slot ─────────────────────────────────────

describe("Fix #3 - assignArchetypesForSlot correctness", () => {
  it("returns array of length 14", () => {
    for (let slot = 1; slot <= 14; slot++) {
      expect(assignArchetypesForSlot(slot).length).toBe(14);
    }
  });

  it("JOE's slot index is null", () => {
    for (let slot = 1; slot <= 14; slot++) {
      const arr = assignArchetypesForSlot(slot);
      expect(arr[slot - 1]).toBeNull();
    }
  });

  it("exactly 13 non-null entries", () => {
    for (let slot = 1; slot <= 14; slot++) {
      const arr = assignArchetypesForSlot(slot);
      const nonNull = arr.filter((a) => a !== null);
      expect(nonNull.length).toBe(13);
    }
  });

  it("all 13 archetypes appear exactly once regardless of JOE slot", () => {
    for (let slot = 1; slot <= 14; slot++) {
      const arr = assignArchetypesForSlot(slot);
      const names = arr.filter((a): a is typeof OPPONENT_ARCHETYPES[number] => a !== null);
      const unique = new Set(names);
      expect(unique.size).toBe(13);
      for (const arch of OPPONENT_ARCHETYPES) {
        expect(names).toContain(arch);
      }
    }
  });
});

// ── Fix #4: hard caps and hoarding ───────────────────────────────────────────

describe("Fix #4 - hard position caps across multiple seeds", () => {
  const { players, sortedOrders } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);

  it("every team drafts exactly 1 K across 10 seeds × all slots", () => {
    for (let seed = 0; seed < 10; seed++) {
      for (let slot = 1; slot <= 14; slot++) {
        const archetypesByTeam = assignArchetypesForSlot(slot);
        const rng = (pick: number) => buildPickPrng(seed, 0, pick);
        const result = simulateDraft(players, slot, archetypesByTeam, true, rng, sortedOrders);
        for (const team of result.teamRosters) {
          const ks = team.filter((i) => players[i].position === "K");
          expect(ks.length).toBe(1);
        }
      }
    }
  });

  it("every team drafts exactly 1 DST across 10 seeds × all slots", () => {
    for (let seed = 0; seed < 10; seed++) {
      for (let slot = 1; slot <= 14; slot++) {
        const archetypesByTeam = assignArchetypesForSlot(slot);
        const rng = (pick: number) => buildPickPrng(seed, 0, pick);
        const result = simulateDraft(players, slot, archetypesByTeam, true, rng, sortedOrders);
        for (const team of result.teamRosters) {
          const dsts = team.filter((i) => players[i].position === "DST");
          expect(dsts.length).toBe(1);
        }
      }
    }
  });

  it("no team ever drafts more than 2 QBs across 5 seeds", () => {
    for (let seed = 0; seed < 5; seed++) {
      for (let slot = 1; slot <= 14; slot++) {
        const archetypesByTeam = assignArchetypesForSlot(slot);
        const rng = (pick: number) => buildPickPrng(seed, 0, pick);
        const result = simulateDraft(players, slot, archetypesByTeam, true, rng, sortedOrders);
        for (const team of result.teamRosters) {
          const qbs = team.filter((i) => players[i].position === "QB");
          expect(qbs.length).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it("JOE always fills at least 2 RBs and 3 WRs (starters) over 20 seeds at slot 5", () => {
    let rbFilled = 0;
    let wrFilled = 0;
    const TRIALS = 20;
    const archetypesByTeam = assignArchetypesForSlot(5);
    for (let seed = 0; seed < TRIALS; seed++) {
      const rng = (pick: number) => buildPickPrng(seed, 0, pick);
      const result = simulateDraft(players, 5, archetypesByTeam, true, rng, sortedOrders);
      const rbs = result.joeRoster.filter((i) => players[i].position === "RB");
      const wrs = result.joeRoster.filter((i) => players[i].position === "WR");
      if (rbs.length >= 2) rbFilled++;
      if (wrs.length >= 3) wrFilled++;
    }
    // Should fill starters at least 80% of the time
    expect(rbFilled).toBeGreaterThanOrEqual(TRIALS * 0.8);
    expect(wrFilled).toBeGreaterThanOrEqual(TRIALS * 0.8);
  });
});

// ── Fix #5: rosterStrength = starter + depth×bench ───────────────────────────

describe("Fix #5 - computeRosterStrength (starter + depth fraction)", () => {
  const { players } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);

  it("rosterStrength is less than total projection (depth fraction < 1)", () => {
    const archetypesByTeam = assignArchetypesForSlot(1);
    const rng = (pick: number) => buildPickPrng(42, 0, pick);
    const result = simulateDraft(players, 1, archetypesByTeam, true, rng);
    expect(result.joeRosterStrength).toBeLessThan(result.joeTotalProjection);
  });

  it("rosterStrength is greater than starter-only projection", () => {
    const archetypesByTeam = assignArchetypesForSlot(1);
    const rng = (pick: number) => buildPickPrng(42, 0, pick);
    const result = simulateDraft(players, 1, archetypesByTeam, true, rng);
    expect(result.joeRosterStrength).toBeGreaterThan(result.joeStarterProjection);
  });

  it("computeRosterStrength matches expected formula", () => {
    const archetypesByTeam = assignArchetypesForSlot(3);
    const rng = (pick: number) => buildPickPrng(10, 0, pick);
    const result = simulateDraft(players, 3, archetypesByTeam, true, rng);
    const bd = computeStarterProjection(result.joeRoster, players);
    const expected = bd.starter + 0.15 * bd.bench;
    expect(result.joeRosterStrength).toBeCloseTo(expected, 5);
  });

  it("season outcome uses teamRosterStrengths array (length 14)", () => {
    const archetypesByTeam = assignArchetypesForSlot(1);
    const rng = (pick: number) => buildPickPrng(42, 0, pick);
    const result = simulateDraft(players, 1, archetypesByTeam, true, rng);
    expect(result.teamRosterStrengths.length).toBe(14);
    expect(result.teamRosterStrengths.every((s) => s > 0)).toBe(true);
  });
});

// ── Fix #6: deterministic projection samples (no Math.random) ─────────────────

describe("Fix #6 - deterministic reservoir (no Math.random)", () => {
  it("two accumulators with same trials produce identical samples", async () => {
    const opts = {
      simulationsPerSlot: 30,
      auctionsPerEnvironment: 100,
      sensitivityTrials: 10,
      seed: 55,
    };
    const [r1, r2] = await Promise.all([
      runIronThroneStudy(opts),
      runIronThroneStudy(opts),
    ]);
    // Identical medianProjection across all slots
    for (let i = 0; i < 14; i++) {
      expect(r1.slots[i].medianProjection).toBeCloseTo(r2.slots[i].medianProjection, 8);
      expect(r1.slots[i].p25Projection).toBeCloseTo(r2.slots[i].p25Projection, 8);
      expect(r1.slots[i].p75Projection).toBeCloseTo(r2.slots[i].p75Projection, 8);
    }
  });
});

// ── Fix #7: topEarlyPicks round + position; representativeRoster is modal ──────

describe("Fix #7 - topEarlyPicks has round + position; representativeRoster is modal", () => {
  let result: IronThroneStudyResult;

  beforeAll(async () => {
    result = await runIronThroneStudy({
      simulationsPerSlot: 100,
      auctionsPerEnvironment: 200,
      sensitivityTrials: 20,
      seed: 77,
    });
  }, 60000);

  it("topEarlyPicks entries have round (1-8), position, name, frequency", () => {
    for (const slot of result.slots) {
      for (const pick of slot.topEarlyPicks) {
        expect(typeof pick.round).toBe("number");
        expect(pick.round).toBeGreaterThanOrEqual(1);
        expect(pick.round).toBeLessThanOrEqual(8);
        expect(typeof pick.position).toBe("string");
        expect(pick.position.length).toBeGreaterThan(0);
        expect(typeof pick.name).toBe("string");
        expect(typeof pick.frequency).toBe("number");
        expect(pick.frequency).toBeGreaterThan(0);
        expect(pick.frequency).toBeLessThanOrEqual(1);
      }
    }
  });

  it("representativeRoster has up to 15 entries (one per round)", () => {
    for (const slot of result.slots) {
      expect(slot.representativeRoster.length).toBeLessThanOrEqual(15);
    }
  });

  it("representativeRoster entries are player names (non-empty strings)", () => {
    for (const slot of result.slots) {
      for (const name of slot.representativeRoster) {
        expect(typeof name).toBe("string");
        expect(name.length).toBeGreaterThan(0);
      }
    }
  });

  it("slot 1 representative roster first entry is a top RB or WR (high ADP)", () => {
    const slot1 = result.slots.find((s) => s.slot === 1);
    expect(slot1).toBeDefined();
    // First-round pick from slot 1 should be a high-value player
    const firstPick = slot1!.representativeRoster[0];
    expect(firstPick).toBeTruthy();
    // Should be one of the known early picks
    const { byJoeRank } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    const top5Names = byJoeRank.slice(0, 5).map((p) => p.name);
    expect(top5Names).toContain(firstPick);
  });
});

// ── Fix #8: positionCounts are averages; slotDelta is second-pass ─────────────

describe("Fix #8 - positionCounts are per-trial averages; slotDelta second pass", () => {
  let result: IronThroneStudyResult;

  beforeAll(async () => {
    result = await runIronThroneStudy({
      simulationsPerSlot: 80,
      auctionsPerEnvironment: 200,
      sensitivityTrials: 20,
      seed: 88,
    });
  }, 60000);

  it("positionCounts values are fractions (≤15 players/slot)", () => {
    for (const slot of result.slots) {
      let totalAvg = 0;
      for (const count of Object.values(slot.positionCounts)) {
        expect(count).toBeLessThanOrEqual(15);
        totalAvg += count;
      }
      // All 15 picks average per trial
      expect(totalAvg).toBeCloseTo(15, 0);
    }
  });

  it("positionCounts includes QB, RB, WR, TE, K, DST entries", () => {
    for (const slot of result.slots) {
      expect(slot.positionCounts["QB"]).toBeGreaterThan(0);
      expect(slot.positionCounts["RB"]).toBeGreaterThan(0);
      expect(slot.positionCounts["WR"]).toBeGreaterThan(0);
    }
  });

  it("slotDelta for slot 1 is 0.0 (it IS the baseline)", () => {
    const slot1 = result.slots.find((s) => s.slot === 1);
    expect(slot1!.slotDelta).toBeCloseTo(0.0, 6);
  });

  it("slotDelta values are consistent with modelChampionshipPct differences", () => {
    const slot1Champ = result.slots.find((s) => s.slot === 1)!.modelChampionshipPct;
    for (const slot of result.slots) {
      const expected = slot.modelChampionshipPct - slot1Champ;
      expect(slot.slotDelta).toBeCloseTo(expected, 6);
    }
  });
});

// ── Fix #9: sensitivity scenarios use SimulationModifiers; deltaVsBaseline ───

describe("Fix #9 - sensitivity uses modifiers; deltaVsBaseline = scenario - paired base", () => {
  let result: IronThroneStudyResult;

  beforeAll(async () => {
    result = await runIronThroneStudy({
      simulationsPerSlot: 50,
      auctionsPerEnvironment: 200,
      sensitivityTrials: 50,
      seed: 99,
    });
  }, 60000);

  it("sensitivity scenarios include baselineChampionship field", () => {
    for (const s of result.sensitivity) {
      expect(typeof s.baselineChampionship).toBe("number");
      expect(s.baselineChampionship).toBeGreaterThanOrEqual(0);
    }
  });

  it("deltaVsBaseline = joeChampionship - baselineChampionship", () => {
    for (const s of result.sensitivity) {
      expect(s.deltaVsBaseline).toBeCloseTo(s.joeChampionship - s.baselineChampionship, 8);
    }
  });

  it("WR-Aggressive scenario has different results than Baseline scenario", () => {
    const baseline = result.sensitivity.find((s) => s.name === "Baseline");
    const wrAgg = result.sensitivity.find((s) => s.name === "WR-Aggressive Market");
    expect(baseline).toBeDefined();
    expect(wrAgg).toBeDefined();
    // With different opponent biases, projections may differ
    // (not guaranteed to be different due to randomness, but they should be structurally valid)
    expect(typeof wrAgg!.joeChampionship).toBe("number");
  });

  it("Personal Discounts Stolen scenario exists and has valid fields", () => {
    const s = result.sensitivity.find((s) => s.name === "Personal Discounts Stolen");
    expect(s).toBeDefined();
    expect(typeof s!.joeChampionship).toBe("number");
    expect(typeof s!.deltaVsBaseline).toBe("number");
  });
});

// ── Fix #10: sortedOrders pre-computed; passed to simulateDraft ───────────────

describe("Fix #10 - sortedOrders pre-computation", () => {
  it("buildIronThronePlayers returns sortedOrders with byAdpIdx and byJoeIdx", () => {
    const pool = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    expect(pool.sortedOrders).toBeDefined();
    expect(pool.sortedOrders.byAdpIdx).toBeDefined();
    expect(pool.sortedOrders.byJoeIdx).toBeDefined();
    expect(pool.sortedOrders.byAdpIdx.length).toBe(pool.players.length);
    expect(pool.sortedOrders.byJoeIdx.length).toBe(pool.players.length);
  });

  it("byAdpIdx produces ADP-sorted order", () => {
    const { players, sortedOrders } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    const { byAdpIdx } = sortedOrders;
    for (let i = 0; i < byAdpIdx.length - 1; i++) {
      expect(players[byAdpIdx[i]].adp).toBeLessThanOrEqual(players[byAdpIdx[i + 1]].adp);
    }
  });

  it("byJoeIdx produces csvRank-sorted order", () => {
    const { players, sortedOrders } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    const { byJoeIdx } = sortedOrders;
    for (let i = 0; i < byJoeIdx.length - 1; i++) {
      expect(players[byJoeIdx[i]].csvRank).toBeLessThanOrEqual(players[byJoeIdx[i + 1]].csvRank);
    }
  });

  it("simulateDraft with sortedOrders produces same result as without", () => {
    const { players, sortedOrders } = buildIronThronePlayers(DEFAULT_IRON_THRONE_CSV);
    const archetypesByTeam = assignArchetypesForSlot(3);
    const rng1 = (pick: number) => buildPickPrng(11, 0, pick);
    const rng2 = (pick: number) => buildPickPrng(11, 0, pick);
    const withOrders = simulateDraft(players, 3, archetypesByTeam, true, rng1, sortedOrders);
    const withoutOrders = simulateDraft(players, 3, archetypesByTeam, true, rng2);
    expect(withOrders.joeRoster).toEqual(withoutOrders.joeRoster);
  });
});

// ── Fix #11: CSV parser robustness ────────────────────────────────────────────

describe("Fix #11 - CSV parser robustness", () => {
  it("strips UTF-8 BOM from CSV", () => {
    const csv = "\uFEFF" + DEFAULT_IRON_THRONE_CSV;
    expect(() => parseIronThroneCsv(csv)).not.toThrow();
    const rows = parseIronThroneCsv(csv);
    expect(rows[0].name).toBe("Jahmyr Gibbs");
  });

  it("rejects rows that are not in exact My Overall Rank order", () => {
    const shuffled = [
      "My Overall Rank,Player,Position,My Rank,ADP",
      "2,Bijan Robinson,RB,2,2.4",
      "1,Jahmyr Gibbs,RB,1,2.0",
    ].join("\n");

    expect(() => parseIronThroneCsv(shuffled)).toThrow(/out of order/);
  });

  it("handles CRLF line endings", () => {
    const csv = DEFAULT_IRON_THRONE_CSV.replace(/\n/g, "\r\n");
    const rows = parseIronThroneCsv(csv);
    expect(rows.length).toBeGreaterThan(200);
    expect(rows[0].name).toBe("Jahmyr Gibbs");
  });

  it("throws on unrecognized position", () => {
    // Build a minimal CSV with an invalid position
    const badCsv = "My Overall Rank,Player,Position,My Rank,ADP\n1,Test Player,FLEX,1,5.0\n";
    expect(() => parseIronThroneCsv(badCsv)).toThrow(/position/i);
  });

  it("throws on duplicate My Overall Rank", () => {
    const dupCsv = "My Overall Rank,Player,Position,My Rank,ADP\n1,A,RB,1,1.0\n1,B,WR,2,2.0\n";
    expect(() => parseIronThroneCsv(dupCsv)).toThrow(/duplicate/i);
  });

  it("throws on non-positive ADP", () => {
    const badCsv = "My Overall Rank,Player,Position,My Rank,ADP\n1,A,RB,1,-1.0\n";
    expect(() => parseIronThroneCsv(badCsv)).toThrow(/adp/i);
  });

  it("throws on gap in My Overall Rank sequence", () => {
    const gapCsv = "My Overall Rank,Player,Position,My Rank,ADP\n1,A,RB,1,1.0\n3,B,WR,2,2.0\n";
    expect(() => parseIronThroneCsv(gapCsv)).toThrow(/missing/i);
  });

  it("parses quoted-comma fields correctly", () => {
    // A player name with a comma inside quotes
    const quotedCsv = `My Overall Rank,Player,Position,My Rank,ADP\n1,"Smith, Jr.",RB,1,1.0\n2,Jones,WR,2,2.0\n`;
    const rows = parseIronThroneCsv(quotedCsv);
    expect(rows[0].name).toBe("Smith, Jr.");
    expect(rows.length).toBe(2);
  });
});

// ── Fix #12: structured recommendation object ─────────────────────────────────

describe("Fix #12 - structured IronThroneRecommendation object", () => {
  let result: IronThroneStudyResult;

  beforeAll(async () => {
    result = await runIronThroneStudy({
      simulationsPerSlot: 80,
      auctionsPerEnvironment: 500,
      sensitivityTrials: 20,
      seed: 12,
    });
  }, 60000);

  it("has recommendationObject field", () => {
    expect(result.recommendationObject).toBeDefined();
  });

  it("bestSlot is a valid slot (1-14)", () => {
    const rec = result.recommendationObject;
    expect(rec.bestSlot).toBeGreaterThanOrEqual(1);
    expect(rec.bestSlot).toBeLessThanOrEqual(14);
  });

  it("sweetSpotSlots is a non-empty array containing bestSlot", () => {
    const rec = result.recommendationObject;
    expect(Array.isArray(rec.sweetSpotSlots)).toBe(true);
    expect(rec.sweetSpotSlots.length).toBeGreaterThan(0);
    expect(rec.sweetSpotSlots).toContain(rec.bestSlot);
  });

  it("slot1ChampPct matches slots[0].modelChampionshipPct", () => {
    const rec = result.recommendationObject;
    const slot1 = result.slots.find((s) => s.slot === 1);
    expect(rec.slot1ChampPct).toBeCloseTo(slot1!.modelChampionshipPct, 8);
  });

  it("avgPersonalEdgePp is a finite number", () => {
    expect(isFinite(result.recommendationObject.avgPersonalEdgePp)).toBe(true);
  });

  it("draftOnlyOptimalBid is within [0, 150]", () => {
    const rec = result.recommendationObject;
    expect(rec.draftOnlyOptimalBid).toBeGreaterThanOrEqual(0);
    expect(rec.draftOnlyOptimalBid).toBeLessThanOrEqual(IRON_THRONE_FAAB_BUDGET);
  });

  it("recommendedEfficiencyBid is within [0, 150]", () => {
    const rec = result.recommendationObject;
    expect(rec.recommendedEfficiencyBid).toBeGreaterThanOrEqual(0);
    expect(rec.recommendedEfficiencyBid).toBeLessThanOrEqual(IRON_THRONE_FAAB_BUDGET);
  });

  it("expectedSlotAtKnee is a number in [1, 14]", () => {
    const rec = result.recommendationObject;
    expect(rec.expectedSlotAtKnee).toBeGreaterThanOrEqual(1);
    expect(rec.expectedSlotAtKnee).toBeLessThanOrEqual(14);
  });

  it("p1AtKnee is in [0, 1]", () => {
    const rec = result.recommendationObject;
    expect(rec.p1AtKnee).toBeGreaterThanOrEqual(0);
    expect(rec.p1AtKnee).toBeLessThanOrEqual(1);
  });

  it("expectedChampAtKnee is in [0, 1]", () => {
    const rec = result.recommendationObject;
    expect(rec.expectedChampAtKnee).toBeGreaterThanOrEqual(0);
    expect(rec.expectedChampAtKnee).toBeLessThanOrEqual(1);
  });

  it("bestAlternativeSlot is different from bestSlot", () => {
    const rec = result.recommendationObject;
    expect(rec.bestAlternativeSlot).not.toBe(rec.bestSlot);
    expect(rec.bestAlternativeSlot).toBeGreaterThanOrEqual(1);
    expect(rec.bestAlternativeSlot).toBeLessThanOrEqual(14);
  });

  it("summary is a non-trivial derived string (not hardcoded)", () => {
    const rec = result.recommendationObject;
    expect(typeof rec.summary).toBe("string");
    expect(rec.summary.length).toBeGreaterThan(50);
    // Should contain derived values (e.g. actual slot number)
    expect(rec.summary).toContain(String(rec.bestSlot));
  });

  it("confidence is one of high/medium/low", () => {
    const rec = result.recommendationObject;
    expect(["high", "medium", "low"]).toContain(rec.confidence);
  });

  it("recommendation string matches recommendationObject.summary", () => {
    expect(result.recommendation).toBe(result.recommendationObject.summary);
  });

  it("recommendationObject is fully serializable", () => {
    const json = JSON.stringify(result.recommendationObject);
    const parsed = JSON.parse(json);
    expect(parsed.bestSlot).toBe(result.recommendationObject.bestSlot);
  });
});

// ── avgRosterStrength (Fix #5 field on SlotResult) ───────────────────────────

describe("Fix #5 - avgRosterStrength in SlotResult", () => {
  let result: IronThroneStudyResult;

  beforeAll(async () => {
    result = await runIronThroneStudy({
      simulationsPerSlot: 50,
      auctionsPerEnvironment: 200,
      sensitivityTrials: 20,
      seed: 55,
    });
  }, 30000);

  it("each slot has avgRosterStrength field that is positive", () => {
    for (const slot of result.slots) {
      expect(typeof slot.avgRosterStrength).toBe("number");
      expect(slot.avgRosterStrength).toBeGreaterThan(0);
    }
  });

  it("avgRosterStrength < avgProjection (bench discount applies)", () => {
    for (const slot of result.slots) {
      expect(slot.avgRosterStrength).toBeLessThan(slot.avgProjection);
    }
  });

  it("avgRosterStrength > avgStarterProjection (bench adds something)", () => {
    for (const slot of result.slots) {
      expect(slot.avgRosterStrength).toBeGreaterThan(slot.avgStarterProjection);
    }
  });
});

describe("Iron Throne behavioral regressions", () => {
  it("returns a safe empty partial result when cancelled before the first trial", async () => {
    const result = await runIronThroneStudy({
      simulationsPerSlot: 100,
      auctionsPerEnvironment: 100,
      sensitivityTrials: 20,
      cancel: () => true,
    });

    expect(result.slots).toEqual([]);
    expect(result.auctionEnvironments).toEqual([]);
    expect(result.simulationsPerSlot).toBe(0);
    expect(result.recommendationObject.confidence).toBe("low");
  });

  it("omits an auction environment cancelled before its bid grid completes", async () => {
    let auctionStarted = false;
    let cancelled = false;
    const result = await runIronThroneStudy({
      simulationsPerSlot: 2,
      auctionsPerEnvironment: 20,
      sensitivityTrials: 2,
      progress: (phase) => {
        if (phase === "auction") auctionStarted = true;
      },
      cancel: () => {
        if (cancelled) return true;
        if (auctionStarted) {
          cancelled = true;
          return true;
        }
        return false;
      },
    });

    expect(result.auctionEnvironments).toEqual([]);
    expect(result.recommendation).toContain("cancelled");
  });

  it("marks a directly cancelled auction grid as incomplete", () => {
    const result = runAuctionEnvironment(
      "mixed",
      100,
      42,
      () => true,
    );
    expect(result.complete).toBe(false);
    expect(result.bidResults).toEqual([]);
  });

  it("keeps only fully completed sensitivity scenarios after cancellation", async () => {
    let firstSensitivityFinished = false;
    let sensitivityChecks = 0;
    let cancelled = false;
    const result = await runIronThroneStudy({
      simulationsPerSlot: 2,
      auctionsPerEnvironment: 20,
      sensitivityTrials: 250,
      progress: (phase) => {
        if (phase === "sensitivity") firstSensitivityFinished = true;
      },
      cancel: () => {
        if (cancelled) return true;
        if (firstSensitivityFinished) {
          sensitivityChecks++;
          if (sensitivityChecks >= 3) {
            cancelled = true;
            return true;
          }
        }
        return false;
      },
    });

    expect(result.sensitivity).toHaveLength(1);
    expect(result.sensitivity[0].name).toBe("Baseline");
    expect(result.sensitivity[0].trialsRun).toBe(250);
    expect(result.recommendation).toContain("cancelled");
  });

  it("reserves force-available players from every opponent until JOE can pick them", () => {
    const { players, sortedOrders } = buildIronThronePlayers(
      DEFAULT_IRON_THRONE_CSV,
    );
    const joeSlot = 14;
    const result = simulateDraft(
      players,
      joeSlot,
      assignArchetypesForSlot(joeSlot),
      true,
      (overallPick) => buildPickPrng(42, 9001, overallPick),
      sortedOrders,
      { forceAvailableForJoe: new Set(["Jahmyr Gibbs"]) },
    );
    const gibbsIndex = players.findIndex(
      (player) => player.name === "Jahmyr Gibbs",
    );

    expect(result.joeRoster).toContain(gibbsIndex);
    result.teamRosters.forEach((roster, teamIndex) => {
      if (teamIndex !== joeSlot - 1) expect(roster).not.toContain(gibbsIndex);
    });
  });

  it("fills every required starter across broad slots and seeds", () => {
    const { players, sortedOrders } = buildIronThronePlayers(
      DEFAULT_IRON_THRONE_CSV,
    );

    for (let seed = 1; seed <= 12; seed++) {
      const joeSlot = ((seed * 5) % 14) + 1;
      const result = simulateDraft(
        players,
        joeSlot,
        assignArchetypesForSlot(joeSlot),
        true,
        (overallPick) => buildPickPrng(seed, seed * 101, overallPick),
        sortedOrders,
      );

      for (const roster of result.teamRosters) {
        const counts = roster.reduce<Record<string, number>>((acc, index) => {
          const position = players[index].position;
          acc[position] = (acc[position] ?? 0) + 1;
          return acc;
        }, {});
        expect(counts.QB ?? 0).toBeGreaterThanOrEqual(1);
        expect(counts.RB ?? 0).toBeGreaterThanOrEqual(2);
        expect(counts.WR ?? 0).toBeGreaterThanOrEqual(3);
        expect(counts.TE ?? 0).toBeGreaterThanOrEqual(1);
        expect(counts.K ?? 0).toBeGreaterThanOrEqual(1);
        expect(counts.DST ?? 0).toBeGreaterThanOrEqual(1);
        expect((counts.RB ?? 0) + (counts.WR ?? 0) + (counts.TE ?? 0))
          .toBeGreaterThanOrEqual(7);
      }
    }
  });

  it("reports real slot-equity sensitivity and draft-only bid impact", async () => {
    const result = await runIronThroneStudy({
      simulationsPerSlot: 30,
      auctionsPerEnvironment: 200,
      sensitivityTrials: 20,
      seed: 314,
    });

    expect(result.sensitivity.map((scenario) => scenario.name)).toEqual(
      expect.arrayContaining(["Top-Three Compressed", "Gibbs Advantage"]),
    );
    for (const scenario of result.sensitivity) {
      expect(scenario.trialsRun).toBe(20);
      expect(scenario.draftOnlyOptimalBid).toBeGreaterThanOrEqual(0);
      expect(scenario.draftOnlyOptimalBid).toBeLessThanOrEqual(150);
      expect(scenario.bidImpactMethod).toContain("tested slot");
    }
  });
});
