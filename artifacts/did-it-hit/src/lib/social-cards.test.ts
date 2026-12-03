import assert from "node:assert/strict";
import test from "node:test";
import type { Bet } from "@workspace/dih-api-client-react";
import { cardDims, cardTheme, listLayout, pageCount, picksSubtitle, sortedBets } from "./social-cards";

test("Week 7 uses one column with 52px rows and a fitted height", () => {
  const l = listLayout(31);
  assert.equal(l.width, 1080);
  assert.equal(l.height, 2192);
  assert.equal(l.columns, 1);
  assert.equal(l.rowH, 52);
  assert.equal(l.fontSize, 34);
  assert.ok(l.listBottom < l.statsTop);
});

test("long lists shrink without pagination, clipping, or overlapping the footer", () => {
  for (const n of [0, 1, 18, 35, 36, 50, 100, 120, 200]) {
    const l = listLayout(n);
    assert.equal(l.columns, 1);
    assert.ok(l.height <= 2400);
    assert.ok(l.listBottom <= l.statsTop - 59);
    assert.ok(l.fontSize < l.rowH);
    assert.equal(pageCount("picks", Array(n)), 1);
    assert.equal(pageCount("results", Array(n)), 1);
  }
  assert.ok(listLayout(36).fontSize < listLayout(31).fontSize);
  assert.deepEqual(cardDims("season", []), { width: 1080, height: 1350 });
});

test("post order uses insertion order within a timestamp, never game kickoff", () => {
  const bets = [
    { id: 3, posted_at: "2026-10-25T05:47:00Z", commence_time: "2026-10-25T12:00:00Z" },
    { id: 2, posted_at: "2026-10-25T05:47:00Z", commence_time: "2026-10-25T23:00:00Z" },
    { id: 1, posted_at: "2026-10-24T05:47:00Z", commence_time: "2026-10-26T23:00:00Z" },
  ] as Bet[];
  assert.deepEqual(sortedBets(bets).map(b => b.id), [1, 2, 3]);
  assert.deepEqual(bets.map(b => b.id), [3, 2, 1]);
});

test("book attribution describes only verified prices", () => {
  const verified = { line_status: "found", verified_odds: 175, verified_book: "draftkings" } as Bet;
  assert.equal(picksSubtitle([verified]), "1 pick · prices verified at post time (DraftKings)");
  const mixed = picksSubtitle([verified, { ...verified, line_status: "manual" }, { ...verified, verified_odds: null }]);
  assert.match(mixed, /1 verified at post time/);
  assert.match(mixed, /1 manual line/);
  assert.match(mixed, /1 unpriced/);
  assert.doesNotMatch(mixed, /prices verified at post time/);
});

test("only NFL 2026 regular-season Week 12 gets the Thanksgiving card dress", () => {
  assert.equal(cardTheme({ season: "2026", season_type: "regular", week: 12 }), "thanksgiving");
  assert.equal(cardTheme({ season: "2026", season_type: "regular", week: 11 }), "default");
  assert.equal(cardTheme({ season: "2026", season_type: "regular", week: 13 }), "default");
  assert.equal(cardTheme({ season: "2026", season_type: "postseason", week: 12 }), "default");
  assert.equal(cardTheme({ season: "2027", season_type: "regular", week: 12 }), "default");
});
