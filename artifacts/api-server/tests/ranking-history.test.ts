import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPublishedEntries,
  projectPlayerHistory,
  publishedContentHash,
  RANKING_HISTORY_TIMEZONE,
  utcPublicationDate,
} from "../src/lib/rankingHistory";

test("published content uses canonical order, current positional-rank semantics and frozen tier presentation", () => {
  const result = buildPublishedEntries([
    { canonicalPlayerId: "a", rank: 1, position: "RB", tierId: "s" },
    { canonicalPlayerId: "b", rank: 2, position: "WR", tierId: null },
    { canonicalPlayerId: "c", rank: 3, position: "RB", tierId: "a" },
    { canonicalPlayerId: "d", rank: 4, position: null, tierId: "missing" },
  ], [{ id: "s", name: "S" }, { id: "a", name: "A" }]);
  assert.deepEqual(result.map(entry => [entry.canonicalPlayerId, entry.overallRank, entry.positionalRank]), [
    ["a", 1, 1], ["b", 2, 1], ["c", 3, 2], ["d", 4, 1],
  ]);
  assert.deepEqual(result[0]?.tier, { id: "s", name: "S", color: "#ef4444", order: 0 });
  assert.deepEqual(result[2]?.tier, { id: "a", name: "A", color: "#f97316", order: 1 });
  assert.equal(result[3]?.tier, null);
  assert.equal(publishedContentHash(result), publishedContentHash(structuredClone(result)));
  assert.notEqual(publishedContentHash(result), publishedContentHash([...result].reverse()));
});

test("publication date is explicitly UTC and cannot be request-selected", () => {
  assert.equal(RANKING_HISTORY_TIMEZONE, "UTC");
  assert.equal(utcPublicationDate(new Date("2026-09-25T00:30:00+02:00")), "2026-09-24");
  assert.throws(() => utcPublicationDate(new Date("invalid")));
});

test("movement uses only immediate preceding set snapshots and positive means earlier minus current", () => {
  const row = (snapshotId: string, publicationDate: string, overallRank: number | null, positionalRank: number | null) => ({
    snapshotId, publicationDate, publishedAt: new Date(`${publicationDate}T12:00:00Z`), sourceRevision: 1,
    overallRank, positionalRank, tierId: null, tierName: null, tierColor: null,
  });
  const history = projectPlayerHistory([
    row("one", "2026-09-21", 8, 4),
    row("two", "2026-09-22", 4, 2),
    row("absent", "2026-09-23", null, null),
    row("four", "2026-09-24", 1, 1),
  ]);
  assert.deepEqual(history.map(point => [point.snapshotId, point.overallMovement, point.positionalMovement]), [
    ["one", null, null],
    ["two", 4, 2],
    ["four", null, null],
  ]);
});