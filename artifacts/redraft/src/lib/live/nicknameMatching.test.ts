// Regression tests for the provider nickname/name-variant matching bug.
//
// Root cause: Sleeper reports some players under nickname first names
// ("Kenny Gainwell") while the local pool uses the formal name
// ("Kenneth Gainwell"). Full-name matching missed, so the sync drafted a
// greyed-out placeholder while the real pool player stayed in
// availablePlayers — still recommendable and auto-pickable. The fix adds a
// first-initial + last-name + position fallback tier that only fires when
// unambiguous in the pool.
import { describe, expect, it } from "vitest";
import { createDraft } from "@/lib/draft/engine";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { defaultLeague } from "@/lib/league";
import {
  buildPlayerMatcher,
  initialLastKey,
  syncProviderPicks,
} from "@/lib/live/liveDraftEngine";
import type { LivePick } from "@/lib/live/liveDraftModels";
import type { PlayerSeed } from "@/lib/draft/models";

function pick(overall: number, name: string, position: string): LivePick {
  return {
    overallPick: overall,
    round: 1,
    draftSlot: overall,
    playerName: name,
    position,
    nflTeam: "TB",
    providerPlayerId: `sp-${overall}`,
    isKeeper: false,
    pickedBy: `Team ${overall}`,
  };
}

const seed = (id: string, name: string, position: string): PlayerSeed =>
  ({ playerId: id, name, position, nflTeam: "FA", adp: 100, byeWeek: 9 }) as PlayerSeed;

describe("initialLastKey", () => {
  it("collapses nickname variants to the same key", () => {
    expect(initialLastKey("Kenny Gainwell")).toBe("k.gainwell");
    expect(initialLastKey("Kenneth Gainwell")).toBe("k.gainwell");
    expect(initialLastKey("Mike Pittman Jr.")).toBe("m.pittman");
    expect(initialLastKey("Michael Pittman Jr.")).toBe("m.pittman");
  });
  it("returns null for single-token names", () => {
    expect(initialLastKey("Cher")).toBeNull();
  });
});

describe("nickname fallback matching (general, no player special-casing)", () => {
  const pool: PlayerSeed[] = [
    seed("a1", "Kenneth Gainwell", "RB"),
    seed("a2", "Michael Pittman Jr.", "WR"),
    seed("a3", "Cameron Skattebo", "RB"),
    // Ambiguous initial+last+pos pair — fallback must refuse to guess.
    seed("b1", "Justin Smith", "WR"),
    seed("b2", "Jaylen Smith", "WR"),
    // Same last name, different position — no ambiguity across positions.
    seed("c1", "Joshua Palmer", "WR"),
  ];
  const matcher = buildPlayerMatcher(pool);

  it("matches nickname first names via initial+last+position", () => {
    expect(matcher.match(pick(1, "Kenny Gainwell", "RB"))).toBe("a1");
    expect(matcher.match(pick(2, "Mike Pittman", "WR"))).toBe("a2");
    expect(matcher.match(pick(3, "Cam Skattebo", "RB"))).toBe("a3");
    expect(matcher.match(pick(4, "Josh Palmer", "WR"))).toBe("c1");
  });

  it("still prefers exact full-name matches", () => {
    expect(matcher.match(pick(5, "Kenneth Gainwell", "RB"))).toBe("a1");
    expect(matcher.match(pick(6, "Michael Pittman Jr.", "WR"))).toBe("a2");
  });

  it("never guesses when initial+last+position is ambiguous", () => {
    expect(matcher.match(pick(7, "J. Smith", "WR"))).toBeNull();
    expect(matcher.match(pick(8, "Jimmy Smith", "WR"))).toBeNull();
  });

  it("never matches across positions", () => {
    expect(matcher.match(pick(9, "Kenny Gainwell", "WR"))).toBeNull();
  });

  it("does not fall back when the full name is ambiguous in the pool", () => {
    const dupPool = [
      seed("d1", "Lamar Jackson", "QB"),
      seed("d2", "Lamar Jackson", "CB"),
    ];
    const m = buildPlayerMatcher(dupPool);
    // Name-only is ambiguous; position disambiguates via exact tier.
    expect(m.match(pick(10, "Lamar Jackson", "QB"))).toBe("d1");
  });

  it("never guesses when name AND position are both duplicated in the pool", () => {
    const dupPool = [
      seed("e1", "Deebo Samuel", "WR"),
      seed("e2", "Deebo Samuel Sr.", "WR"), // normalizes identically
    ];
    const m = buildPlayerMatcher(dupPool);
    expect(m.match(pick(11, "Deebo Samuel", "WR"))).toBeNull();
    expect(m.match(pick(12, "Deebo Samuel Sr.", "WR"))).toBeNull();
    // The initial+last fallback must not resurrect the ambiguity either.
    expect(m.match(pick(13, "D. Samuel", "WR"))).toBeNull();
  });
});

describe("Kenneth Gainwell regression — full sync flow over the real pool", () => {
  const gainwell = MOCK_PLAYERS.find((p) => p.name === "Kenneth Gainwell")!;

  it("applies a Sleeper 'Kenny Gainwell' pick exactly once: removed from the pool, in history, no placeholder", () => {
    const draft = createDraft({ ...defaultLeague, size: 12 }, [...MOCK_PLAYERS], {
      userDraftSlot: 10,
    });
    const matcher = buildPlayerMatcher(MOCK_PLAYERS);
    const sleeperPick = pick(1, "Kenny Gainwell", "RB");

    // Duplicate + repeated delivery: apply once, never twice.
    const result = syncProviderPicks(draft, [sleeperPick, sleeperPick], matcher);
    expect(result.placeholders).toHaveLength(0);
    expect(result.unmatched).toHaveLength(0);
    expect(result.applied).toHaveLength(1);

    const next = result.draft;
    // 1-2. Applied exactly once; removed from the available pool.
    expect(next.draftHistory).toHaveLength(1);
    expect(next.draftHistory[0].player.playerId).toBe(gainwell.playerId);
    expect(
      next.availablePlayers.some((p) => p.playerId === gainwell.playerId),
    ).toBe(false);
    // 3-4. Recommendations and CPU/auto-pick both draw exclusively from
    // availablePlayers, so removal makes him unrecommendable/unpickable.
    // 5. Board renders draftHistory — the pick shows as a real drafted
    // player, not a greyed placeholder.
    expect(next.draftHistory[0].player.name).toBe("Kenneth Gainwell");

    // Re-delivering the same snapshot later is a no-op (idempotent).
    const again = syncProviderPicks(next, [sleeperPick], matcher);
    expect(again.applied).toHaveLength(0);
    expect(again.conflicts).toHaveLength(0);
    expect(again.draft.draftHistory).toHaveLength(1);
  });

  it("handles out-of-order delivery: a gap holds the nickname pick until filled", () => {
    const players = MOCK_PLAYERS.slice(0, 3);
    const draft = createDraft({ ...defaultLeague, size: 12 }, [...MOCK_PLAYERS], {
      userDraftSlot: 10,
    });
    const matcher = buildPlayerMatcher(MOCK_PLAYERS);
    const late = pick(2, "Kenny Gainwell", "RB");

    // Pick 2 arrives before pick 1 — nothing applies yet.
    const first = syncProviderPicks(draft, [late], matcher);
    expect(first.applied).toHaveLength(0);
    expect(first.draft.draftHistory).toHaveLength(0);

    // Gap fills — both apply, in order, exactly once each.
    const second = syncProviderPicks(
      first.draft,
      [pick(1, players[0].name, players[0].position), late],
      matcher,
    );
    expect(second.applied).toHaveLength(2);
    expect(second.draft.draftHistory.map((p) => p.overallPick)).toEqual([1, 2]);
    expect(
      second.draft.availablePlayers.some(
        (p) => p.playerId === gainwell.playerId,
      ),
    ).toBe(false);
  });
});
