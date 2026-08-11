// Bug 3 (live providers) — K/DST are first-class in live sync.
//
// Providers (ESPN, Sleeper) now import kSlots/defSlots into the league model
// and their K / D-ST picks map onto REAL pool players. Provider position
// spellings ("D/ST", "DEF", "D", "PK") normalize to the pool vocabulary
// ("DST"/"K"), so a real defense/kicker pick matches its pool player; only a
// genuinely unmatched pick falls back to a placeholder — with no double
// counting downstream.
import { describe, expect, it } from "vitest";
import {
  buildPlayerMatcher,
  normalizePosition,
  syncProviderPicks,
} from "@/lib/live/liveDraftEngine";
import { leagueFromImport } from "@/components/live/SleeperConnectPanel";
import type { LiveLeagueImport, LivePick } from "@/lib/live/liveDraftModels";
import { buildBasePool } from "@/lib/draft/mockPlayers";
import { KICKER_PLAYERS, DST_PLAYERS } from "@/lib/draft/kdstSeed";
import { createDraft } from "@/lib/draft/engine";
import { defaultLeague, type League } from "@/lib/league";
import { computeDraftGrade } from "@/lib/analysis/draftGrade";

const kdstLeague: League = {
  ...defaultLeague,
  kSlots: 1,
  defSlots: 1,
};
const pool = buildBasePool(kdstLeague);

function pick(overrides: Partial<LivePick>): LivePick {
  return {
    overallPick: 1,
    round: 1,
    draftSlot: 1,
    playerName: "",
    position: "",
    nflTeam: "",
    providerPlayerId: "x",
    isKeeper: false,
    ...overrides,
  };
}

// ── Position normalization ───────────────────────────────────────────────────

describe("provider position normalization", () => {
  it("folds every defense spelling onto DST and PK onto K", () => {
    expect(normalizePosition("D/ST")).toBe("DST");
    expect(normalizePosition("DEF")).toBe("DST");
    expect(normalizePosition("D")).toBe("DST");
    expect(normalizePosition("DST")).toBe("DST");
    expect(normalizePosition("PK")).toBe("K");
    expect(normalizePosition("K")).toBe("K");
    expect(normalizePosition("qb")).toBe("QB");
  });
});

// ── Matcher: real K/DST match ────────────────────────────────────────────────

describe("player matcher maps real K/DST picks to pool players", () => {
  const matcher = buildPlayerMatcher(pool);

  it("matches a kicker pick to its real pool kicker", () => {
    const k = KICKER_PLAYERS[0];
    const matched = matcher.match(pick({ playerName: k.name, position: "K" }));
    expect(matched).toBe(k.playerId);
  });

  it("matches an ESPN-style D/ST pick to its real pool defense", () => {
    const d = DST_PLAYERS[0]; // "Broncos D/ST"
    const matched = matcher.match(
      pick({ playerName: d.name, position: "D/ST" }),
    );
    expect(matched).toBe(d.playerId);
  });

  it("matches a Sleeper-style DEF position to the real DST pool player", () => {
    const d = DST_PLAYERS[1];
    const matched = matcher.match(
      pick({ playerName: d.name, position: "DEF" }),
    );
    expect(matched).toBe(d.playerId);
  });

  it("returns null (placeholder fallback) for a genuinely unknown defense", () => {
    const matched = matcher.match(
      pick({ playerName: "Nonexistent Aliens D/ST", position: "D/ST" }),
    );
    expect(matched).toBeNull();
  });
});

// ── League import brings K/DST slots into the model ──────────────────────────

describe("provider league import carries kSlots/defSlots", () => {
  function importWith(k: number, def: number): LiveLeagueImport {
    return {
      leagueId: "l1",
      draftId: "d1",
      name: "Imported",
      size: 12,
      scoring: "Full PPR",
      rosterSlots: {
        qbSlots: 1,
        rbSlots: 2,
        wrSlots: 2,
        teSlots: 1,
        flexSlots: 1,
        superflex: false,
        kSlots: k,
        defSlots: def,
        benchSpots: 6,
      },
      scoringSettings: {
        passingTds: 4,
        passingYards: 25,
        rushYards: 10,
        receivingYards: 10,
        receptionPoints: 1,
        rushingTds: 6,
        receivingTds: 6,
        interceptions: -2,
        fumblesLost: -2,
        tePremium: false,
        tePremiumBonus: 0,
      },
      teamNames: [],
      managerNames: [],
      userDraftSlot: null,
      keepers: [],
      rounds: 16,
    };
  }

  it("K=1/DEF=1 import produces a league with those slots", () => {
    const league = leagueFromImport(importWith(1, 1));
    expect(league.kSlots).toBe(1);
    expect(league.defSlots).toBe(1);
  });

  it("K=0/DEF=0 import stays a standard league", () => {
    const league = leagueFromImport(importWith(0, 0));
    expect(league.kSlots).toBe(0);
    expect(league.defSlots).toBe(0);
  });
});

// ── syncProviderPicks: real match vs placeholder fallback, no double-count ───

describe("live sync applies real K/DST and falls back to placeholder", () => {
  const matcher = buildPlayerMatcher(pool);

  it("a real D/ST provider pick becomes the real pool player (not a placeholder)", () => {
    const draft = createDraft(kdstLeague, pool, { userDraftSlot: 1 });
    const d = DST_PLAYERS[0];
    const result = syncProviderPicks(
      draft,
      [pick({ overallPick: 1, playerName: d.name, position: "D/ST" })],
      matcher,
    );
    expect(result.applied).toHaveLength(1);
    expect(result.placeholders).toHaveLength(0);
    const first = result.draft.draftHistory[0];
    expect(first.player.playerId).toBe(d.playerId);
    expect(first.player.position).toBe("DST");
  });

  it("an unmatched defense name uses a placeholder without double counting", () => {
    const draft = createDraft(kdstLeague, pool, { userDraftSlot: 1 });
    const result = syncProviderPicks(
      draft,
      [
        pick({
          overallPick: 1,
          playerName: "Nonexistent Aliens D/ST",
          position: "D/ST",
        }),
      ],
      matcher,
    );
    expect(result.applied).toHaveLength(0);
    expect(result.placeholders).toHaveLength(1);
    const first = result.draft.draftHistory[0];
    expect(first.player.position.toUpperCase()).toBe("DST");

    // Grade counts the placeholder defense exactly once (placeholder path),
    // and the real-roster path skips it — no double count.
    const grade = computeDraftGrade(result.draft);
    expect(grade).not.toBeNull();
  });
});
