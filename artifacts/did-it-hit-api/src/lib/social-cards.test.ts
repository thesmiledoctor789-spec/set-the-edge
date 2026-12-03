import { test } from "node:test";
import assert from "node:assert/strict";
import { socialCardStats } from "./social-cards";
import { summary, type BetRow } from "./records";

function pick(overrides: Partial<BetRow> = {}): BetRow {
  return { week: 1, result: "win", verified_odds: 200, line_status: "found", record_excluded: false,
    posted_at: new Date("2026-09-10T12:00:00Z"), settled_at: new Date("2026-09-11T12:00:00Z"),
    clv_pct: null, ...overrides } as BetRow;
}

test("social cards exactly reuse creator summaries and correctly scope week totals", () => {
  const bets = [pick({ clv_pct: 5 }), pick({ result: "loss", clv_pct: -2 }),
    pick({ week: 2, clv_pct: 0 }), pick({ result: "pending", week: 2 }),
    pick({ result: "void" }), pick({ result: "push" })];
  const card = socialCardStats(bets, 1);
  assert.deepEqual(card.season_summary, summary(bets));
  assert.deepEqual(card.week_summary, summary(bets.filter(b => b.week === 1)));
  assert.equal(card.week_summary.metrics.profit, 1);
  assert.equal(card.season_summary.metrics.profit, 3);
  assert.equal(card.closing.samples, 3);
  assert.equal(card.closing.beaten, 1);
  assert.ok(Math.abs(card.closing.beat_pct! - 100 / 3) < 1e-10);
});

test("no-bet exclusions and unpriced hand grades never fabricate returns or CLV", () => {
  const bets = [pick({ verified_odds: null, line_status: "not_found" }),
    pick({ result: "loss", record_excluded: true, clv_pct: 9 }),
    pick({ result: "loss", line_status: "pending_lookup", verified_odds: 400 })];
  const card = socialCardStats(bets, 1);
  assert.equal(card.week_bets.length, 3, "Excluded picks remain visible as no bet");
  assert.equal(card.week_summary.metrics.wins, 1);
  assert.equal(card.week_summary.metrics.losses, 1);
  assert.equal(card.week_summary.metrics.profit, 0);
  assert.equal(card.week_summary.metrics.priced_settled, 0);
  assert.deepEqual(card.closing, { samples: 0, beaten: 0, beat_pct: null });
  assert.deepEqual(card.season_summary.trend, []);
});

test("empty weeks and seasons have zero metrics but no invented closing sample", () => {
  const card = socialCardStats([], 18);
  assert.deepEqual(card.week_bets, []);
  assert.equal(card.week_summary.metrics.bets, 0);
  assert.equal(card.closing.beat_pct, null);
});
