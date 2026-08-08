// Archive dedupe invariants: completing, exiting, and re-opening a draft
// must produce exactly one archive entry; abandoned drafts with picks are
// archived; empty drafts never are.
import { beforeEach, describe, expect, it } from "vitest";
import { leagueFormSchema, defaultLeague, type League } from "@/lib/league";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import {
  deserializeDraft,
  serializeDraft,
} from "@/lib/draft/serialization";
import type { Draft, PlayerSeed } from "@/lib/draft/models";
import {
  archiveDraft,
  deleteArchivedDraft,
  listArchivedDrafts,
} from "./draftArchiveStore";

const league: League = leagueFormSchema.parse({
  ...defaultLeague,
  name: "Test League",
  size: 8,
  benchSpots: 0, // 7 roster spots/team → 56 total picks
});

function makePool(count: number): PlayerSeed[] {
  const positions = ["QB", "RB", "WR", "TE"] as const;
  return Array.from({ length: count }, (_, i) => ({
    playerId: `p${i + 1}`,
    name: `Player ${i + 1}`,
    position: positions[i % positions.length],
    nflTeam: "FA",
    adp: i + 1,
    byeWeek: 5,
    defaultProjection: {} as PlayerSeed["defaultProjection"],
  }));
}

function draftWithPicks(picks: number): Draft {
  let d = createDraft(league, makePool(200), { userDraftSlot: 1 });
  for (let i = 0; i < picks && !d.draftComplete; i++) {
    d = draftPlayer(d, d.availablePlayers[0].playerId);
  }
  return d;
}

function completeDraft(): Draft {
  let d = createDraft(league, makePool(200), { userDraftSlot: 1 });
  while (!d.draftComplete) {
    d = draftPlayer(d, d.availablePlayers[0].playerId);
  }
  return d;
}

function clearArchive() {
  for (const entry of [...listArchivedDrafts()]) {
    deleteArchivedDraft(entry.id);
  }
}

beforeEach(() => {
  clearArchive();
});

describe("archiveDraft", () => {
  it("never archives a draft with zero picks", () => {
    const d = createDraft(league, makePool(200), {});
    expect(archiveDraft({ draft: d, source: "mock" })).toBeNull();
    expect(listArchivedDrafts()).toHaveLength(0);
  });

  it("archives an abandoned draft that has picks", () => {
    const d = draftWithPicks(5);
    const entry = archiveDraft({ draft: d, source: "mock" });
    expect(entry).not.toBeNull();
    expect(entry!.complete).toBe(false);
    expect(entry!.pickCount).toBe(5);
    expect(entry!.source).toBe("mock");
    expect(listArchivedDrafts()).toHaveLength(1);
  });

  it("complete → exit → reopen produces exactly one entry (dedupe)", () => {
    const d = completeDraft();
    // Completion auto-archive:
    expect(archiveDraft({ draft: d, source: "league" })).not.toBeNull();
    // Exit-draft archive attempt on the same state:
    expect(archiveDraft({ draft: d, source: "league" })).toBeNull();
    // Reopen: the draft round-trips through the persisted snapshot before
    // the completion effect re-fires — dedupe must still hold.
    const reopened = deserializeDraft(
      JSON.parse(JSON.stringify(serializeDraft(d))),
    );
    expect(reopened).not.toBeNull();
    expect(archiveDraft({ draft: reopened!, source: "league" })).toBeNull();
    expect(listArchivedDrafts()).toHaveLength(1);
  });

  it("dedupes across the compact stored snapshot (pool dropped)", () => {
    const d = draftWithPicks(10);
    archiveDraft({ draft: d, source: "sleeper-mock" });
    // Second attempt after the entry was stored WITHOUT availablePlayers.
    expect(archiveDraft({ draft: d, source: "sleeper-mock" })).toBeNull();
    expect(listArchivedDrafts()).toHaveLength(1);
  });

  it("distinct pick sequences archive as separate entries", () => {
    const a = draftWithPicks(4);
    let b = createDraft(league, makePool(200), {});
    // Different picks: take the 2nd-ranked player each time.
    for (let i = 0; i < 4; i++) {
      b = draftPlayer(b, b.availablePlayers[1].playerId);
    }
    expect(archiveDraft({ draft: a, source: "mock" })).not.toBeNull();
    expect(archiveDraft({ draft: b, source: "mock" })).not.toBeNull();
    expect(listArchivedDrafts()).toHaveLength(2);
  });

  it("same picks under different sources archive separately", () => {
    const d = draftWithPicks(3);
    expect(archiveDraft({ draft: d, source: "mock" })).not.toBeNull();
    expect(archiveDraft({ draft: d, source: "league" })).not.toBeNull();
    expect(listArchivedDrafts()).toHaveLength(2);
  });
});
