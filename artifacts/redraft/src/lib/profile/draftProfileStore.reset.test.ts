// Reset Order helper (Bug 1) + CSV-import full-pool coverage.
//
// resetRankingOrder must restore the default consensus (ADP) order for the
// WHOLE pool by clearing the stored rankings list and every DERIVED
// rankOverride, while PRESERVING tiers/favorites/fades/notes/projection
// overrides. "Reset all" (players:{}) must not affect the stored order.
import { beforeEach, describe, expect, it } from "vitest";
import {
  getCompleteRankMap,
  getDraftProfile,
  resetRankingOrder,
  setPlayerPreference,
  setRanking,
  updateDraftProfile,
} from "./draftProfileStore";
import { completeRanking, type RankablePlayer } from "./rankings";
import { parseRankingsCsv, type BasePlayerRow } from "./rankingsCsv";

// Small live pool; unsorted-by-ADP on purpose so the ADP sort is exercised.
const POOL: RankablePlayer[] = [
  { playerId: "p1", adp: 1 },
  { playerId: "p2", adp: 2 },
  { playerId: "p3", adp: 3 },
  { playerId: "p4", adp: 4 },
  { playerId: "p5", adp: 5 },
];
const ADP_ORDER = ["p1", "p2", "p3", "p4", "p5"];

const CSV_POOL: BasePlayerRow[] = [
  { playerId: "p1", name: "Alpha One", position: "RB", nflTeam: "AAA" },
  { playerId: "p2", name: "Bravo Two", position: "WR", nflTeam: "BBB" },
  { playerId: "p3", name: "Charlie Three", position: "TE", nflTeam: "CCC" },
  { playerId: "p4", name: "Delta Four", position: "QB", nflTeam: "DDD" },
  { playerId: "p5", name: "Echo Five", position: "RB", nflTeam: "EEE" },
];

function ranksInOrder(): string[] {
  const map = getCompleteRankMap(POOL);
  return [...map.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

beforeEach(() => {
  // No saved leagues ⇒ the default profile slot is active. Reset it to empty
  // so each test starts from a clean, known profile.
  localStorage.clear();
  updateDraftProfile(() => ({
    version: 2,
    updatedAt: new Date(0).toISOString(),
    preferenceStrength: "balanced",
    players: {},
    rankings: [],
  }));
});

describe("resetRankingOrder", () => {
  it("restores default ADP order and clears rankOverrides", () => {
    // Custom order: p5 dragged to the top (deviates from consensus).
    setRanking(["p5", "p1", "p2", "p3", "p4"], POOL);
    expect(getDraftProfile().players.p5?.rankOverride).toBe(1);

    resetRankingOrder();

    // Stored list cleared; resolved order is pristine ADP for the full pool.
    expect(getDraftProfile().rankings).toEqual([]);
    expect(ranksInOrder()).toEqual(ADP_ORDER);
    // Every derived rankOverride is gone.
    for (const pref of Object.values(getDraftProfile().players)) {
      expect(pref.rankOverride).toBeUndefined();
    }
  });

  it("preserves tiers, favorites, fades, notes and projection overrides", () => {
    setRanking(["p5", "p4", "p3", "p2", "p1"], POOL);
    setPlayerPreference("p2", { tier: 1, favorite: true });
    setPlayerPreference("p3", { fade: true, note: "sleeper" });
    setPlayerPreference("p4", { projectionPoints: 250 });

    resetRankingOrder();

    const players = getDraftProfile().players;
    expect(players.p2).toEqual({ tier: 1, favorite: true });
    expect(players.p3).toEqual({ fade: true, note: "sleeper" });
    expect(players.p4).toEqual({ projectionPoints: 250 });
    // Full pool still present with contiguous ranks.
    expect(ranksInOrder()).toEqual(ADP_ORDER);
  });
});

describe('"Reset all" (players:{}) does not touch stored order', () => {
  it("keeps the ranking list; full pool still resolves", () => {
    const custom = ["p3", "p1", "p2", "p4", "p5"];
    setRanking(custom, POOL);
    // Simulate the page's "Reset all": clear per-player prefs only.
    updateDraftProfile((p) => ({ ...p, players: {} }));

    // Ordered rankings list is intact (order preserved, no player dropped).
    expect(getDraftProfile().rankings).toEqual(custom);
    expect(ranksInOrder()).toEqual(custom);
  });
});

describe("CSV import keeps the full pool", () => {
  it("resolves to every pool player after a PARTIAL import", () => {
    // A CSV naming only p3 and p1.
    const csv = "name\nCharlie Three\nAlpha One";
    const { orderedPlayerIds } = parseRankingsCsv(csv, CSV_POOL);
    expect(orderedPlayerIds).toEqual(["p3", "p1"]);

    // Mirror the page's handleImportCsvRankings composition.
    const current = completeRanking(getDraftProfile().rankings, POOL);
    const imported = new Set(orderedPlayerIds);
    const full = [
      ...orderedPlayerIds,
      ...current.filter((id) => !imported.has(id)),
    ];
    setRanking(full, POOL);

    // Named players lead; every pool player is still present, contiguous.
    expect(ranksInOrder().slice(0, 2)).toEqual(["p3", "p1"]);
    expect(new Set(ranksInOrder())).toEqual(new Set(ADP_ORDER));
    expect(ranksInOrder().length).toBe(POOL.length);
  });
});
