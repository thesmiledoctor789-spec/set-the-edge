// Milestone 3 — Sportsbook Discrepancy Engine test suite.
// Covers spec 24-item list #1-21 + #24 (22-23 are frontend). Run with:
//   node --test tests/weekly-discrepancy.test.mjs
// The TS engine is bundled on the fly via esbuild; @workspace/db, drizzle-orm
// and the logger are stubbed so no runtime deps / real queries are needed.
// `readWeeklyRows` is fed via globalThis.__discRows so getDiscrepancies() can be
// exercised without a real database.

process.env.WEEKLY_ODDS_REFRESH_HOURS_UTC ??= "1,7,13,19";
process.env.SGO_MIN_REQUEST_SPACING_MS ??= "0";

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, "..", "src", "lib", "playerProps");

async function loadEngine() {
  const outdir = mkdtempSync(path.join(tmpdir(), "weekly-disc-"));
  const outfile = path.join(outdir, "mod.mjs");
  await build({
    entryPoints: [path.join(SRC, "weeklyDiscrepancy.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    plugins: [
      {
        name: "stub-deps",
        setup(b) {
          b.onResolve({ filter: /@workspace\/db/ }, () => ({ path: "db-stub", namespace: "stub" }));
          b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: "drizzle-stub", namespace: "stub" }));
          b.onResolve({ filter: /\/logger(\.js)?$/ }, () => ({ path: "logger-stub", namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "db-stub")
              return {
                // A db whose select().from().where() resolves to scripted rows.
                contents: `
                  const rowsHandle = () => {
                    let table = null;
                    const h = {
                      select(){ return h; },
                      from(value){ table = value; return h; },
                      where(){
                        return Promise.resolve(
                          table?.__name === "refresh"
                            ? []
                            : (globalThis.__discRows || [])
                        );
                      },
                      then(res){
                        res(
                          table?.__name === "refresh"
                            ? []
                            : (globalThis.__discRows || [])
                        );
                      },
                    };
                    return h;
                  };
                  export const db = { select: (...a)=> rowsHandle().select(...a) };
                  export const weeklyOddsLinesTable = { __name: "lines" };
                  export const weeklyOddsBudgetTable = {};
                  export const weeklyOddsRefreshStateTable = { __name: "refresh" };
                `,
                loader: "js",
              };
            if (args.path === "drizzle-stub")
              return {
                contents:
                  "export function eq(){return{};}export function and(){return{};}export function inArray(){return{};}export function sql(){return{};}sql.raw=()=>({});",
                loader: "js",
              };
            return { contents: "export const logger={info(){},warn(){},error(){}};", loader: "js" };
          });
        },
      },
    ],
  });
  return import(outfile);
}

const engineP = loadEngine();

// ── Row + active-week helpers ────────────────────────────────────────────────

const T0 = new Date("2026-08-18T12:00:00Z"); // a stable "now" for tests
const active = { season: 2026, week: 2, weekType: "preseason", weekLabel: "Preseason Week 2" };

let idc = 0;
function row(over) {
  idc += 1;
  return {
    providerEventId: "EVT",
    season: 2026,
    week: 2,
    weekType: "preseason",
    eventStart: new Date("2026-08-21T00:00:00Z"),
    homeTeam: "HOU",
    awayTeam: "LV",
    marketKey: "recYds",
    marketClass: "player_prop",
    side: "over",
    category: "receiving",
    playerName: "Player X",
    providerPlayerId: "P1",
    sportsbook: "draftkings",
    line: 78.5,
    odds: -110,
    available: true,
    lastUpdated: T0,
    fetchedAt: T0,
    ...over,
  };
}
// Build a selection group: same event/market/side/player, varying books.
function selection(base, books) {
  return books.map((b) => row({ ...base, ...b }));
}

// ── 1-4. Two / three / four-book discrepancies ───────────────────────────────

test("[1] two-book discrepancy is ranked (>=2 books) with a normalized score", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection({ marketKey: "recYds", marketClass: "player_prop", category: "receiving" }, [
    { sportsbook: "draftkings", line: 77.5, odds: -110 },
    { sportsbook: "fanduel", line: 79.5, odds: -110 },
  ]);
  const items = buildDiscrepancyItems(rows, active, T0.getTime());
  assert.equal(items.length, 1);
  assert.equal(items[0].bookCount, 2);
  assert.equal(items[0].lineRange.spread, 2);
  assert.ok(items[0].normalizedScore > 0);
});

test("[2] three-book discrepancy computes median consensus across 3 books", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection({}, [
    { sportsbook: "draftkings", line: 77.5, odds: -110 },
    { sportsbook: "betmgm", line: 78.5, odds: -110 },
    { sportsbook: "fanduel", line: 79.5, odds: -110 },
  ]);
  const items = buildDiscrepancyItems(rows, active, T0.getTime());
  assert.equal(items[0].bookCount, 3);
  assert.equal(items[0].consensusLine, 78.5); // median of 77.5/78.5/79.5
});

test("[3] four-book discrepancy (spec example): consensus + range + high/low books", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection({}, [
    { sportsbook: "draftkings", line: 78.5, odds: -115 },
    { sportsbook: "betmgm", line: 79.5, odds: -110 },
    { sportsbook: "fanduel", line: 80.5, odds: -110 },
    { sportsbook: "bet365", line: 77.5, odds: -110 },
  ]);
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.bookCount, 4);
  assert.equal(it.consensusLine, 79); // median of 77.5,78.5,79.5,80.5
  assert.deepEqual(it.lineRange, { low: 77.5, high: 80.5, spread: 3 });
  assert.equal(it.highestLineBook, "fanduel");
  assert.equal(it.lowestLineBook, "bet365");
});

// ── 4/18. Missing sportsbook / missing data never becomes zero ───────────────

test("[4] a missing sportsbook simply does not contribute (no zero line)", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // Only 2 of 4 books present; consensus/range use ONLY the present books.
  const rows = selection({}, [
    { sportsbook: "draftkings", line: 78.5, odds: -110 },
    { sportsbook: "fanduel", line: 80.5, odds: -110 },
  ]);
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.bookCount, 2);
  assert.equal(it.consensusLine, 79.5); // median of only 78.5/80.5, not diluted by 0
  assert.equal(it.books.length, 2);
  assert.ok(!it.books.some((b) => b.book === "betmgm"));
});

test("[18] an unavailable row is excluded (never fabricated / never zeroed)", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection({}, [
    { sportsbook: "draftkings", line: 78.5, odds: -110 },
    { sportsbook: "fanduel", line: 80.5, odds: -110 },
    { sportsbook: "betmgm", line: 79.5, odds: -110, available: false },
  ]);
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.bookCount, 2);
  assert.ok(!it.books.some((b) => b.book === "betmgm"));
});

// ── 5-6. Identical / different lines ──────────────────────────────────────────

test("[5] identical lines → zero line spread → lineDiscrepancy 0, type=price when prices differ", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection({}, [
    { sportsbook: "draftkings", line: 78.5, odds: -120 },
    { sportsbook: "fanduel", line: 78.5, odds: 105 },
  ]);
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.lineRange.spread, 0);
  assert.equal(it.lineDiscrepancy, 0);
  assert.equal(it.discrepancyType, "price");
});

test("[6] different lines produce a proportional lineDiscrepancy", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const small = buildDiscrepancyItems(
    selection({ marketKey: "recYds" }, [
      { sportsbook: "draftkings", line: 78, odds: -110 },
      { sportsbook: "fanduel", line: 79, odds: -110 },
    ]),
    active,
    T0.getTime(),
  )[0];
  const big = buildDiscrepancyItems(
    selection({ marketKey: "recYds" }, [
      { sportsbook: "draftkings", line: 75, odds: -110 },
      { sportsbook: "fanduel", line: 82, odds: -110 },
    ]),
    active,
    T0.getTime(),
  )[0];
  assert.ok(big.lineDiscrepancy > small.lineDiscrepancy);
});

// ── 7-8. Identical / different prices ─────────────────────────────────────────

test("[7] identical prices AND identical lines → EXCLUDED (zero discrepancy)", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // All books agree on both line and price → no discrepancy → not ranked.
  const items = buildDiscrepancyItems(
    selection({}, [
      { sportsbook: "draftkings", line: 78.5, odds: -110 },
      { sportsbook: "fanduel", line: 78.5, odds: -110 },
    ]),
    active,
    T0.getTime(),
  );
  assert.equal(items.length, 0);
});

test("[7b] identical prices but DIFFERENT lines → ranked line-only; no comparable price group", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // Two distinct lines, one book each → no line group has >= 2 books, so price
  // is not scorable (null). The material line spread still makes it 'line'.
  const it = buildDiscrepancyItems(
    selection({}, [
      { sportsbook: "draftkings", line: 77.5, odds: -110 },
      { sportsbook: "fanduel", line: 79.5, odds: -110 },
    ]),
    active,
    T0.getTime(),
  )[0];
  assert.equal(it.priceDiscrepancy, null);
  assert.equal(it.discrepancyType, "line"); // no material price → not 'both'
});

test("[8] different prices at the same line → best/worst identified, priceDiscrepancy>0", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // Spec example: DK -120, MGM -115, FD +105 all at 78.5 → FD best price.
  const it = buildDiscrepancyItems(
    selection({}, [
      { sportsbook: "draftkings", line: 78.5, odds: -120 },
      { sportsbook: "betmgm", line: 78.5, odds: -115 },
      { sportsbook: "fanduel", line: 78.5, odds: 105 },
    ]),
    active,
    T0.getTime(),
  )[0];
  assert.equal(it.bestPrice.book, "fanduel");
  assert.equal(it.bestPrice.odds, 105);
  assert.equal(it.worstPrice.book, "draftkings");
  assert.ok(it.priceDiscrepancy > 0);
});

// ── 9-10. Positive / negative American odds ordering ─────────────────────────

test("[9] positive American odds: +115 is better than +105", async () => {
  const { bestPriceAtCommonLine } = await engineP;
  const { best } = bestPriceAtCommonLine([
    { book: "a", line: 78.5, odds: 105 },
    { book: "b", line: 78.5, odds: 115 },
  ]);
  assert.equal(best.book, "b");
});

test("[10] negative American odds: -105 is better than -120", async () => {
  const { bestPriceAtCommonLine } = await engineP;
  const { best } = bestPriceAtCommonLine([
    { book: "a", line: 78.5, odds: -120 },
    { book: "b", line: 78.5, odds: -105 },
  ]);
  assert.equal(best.book, "b");
});

// ── 11. Different line + different odds → NO naive comparison ─────────────────

test("[11] different line + different odds → bestPrice null (cross-line ambiguous)", async () => {
  const { buildDiscrepancyItems, bestPriceAtCommonLine } = await engineP;
  // 78.5 -120 vs 80.5 -105: two distinct lines, one book each → ambiguous.
  const { best } = bestPriceAtCommonLine([
    { book: "a", line: 78.5, odds: -120 },
    { book: "b", line: 80.5, odds: -105 },
  ]);
  assert.equal(best, null, "never naively compares across different lines");
  const it = buildDiscrepancyItems(
    selection({}, [
      { sportsbook: "draftkings", line: 78.5, odds: -120 },
      { sportsbook: "fanduel", line: 80.5, odds: 105 },
    ]),
    active,
    T0.getTime(),
  )[0];
  assert.equal(it.bestPrice, null);
  assert.ok(it.books.length === 2, "both shown even though best price is ambiguous");
});

// ── 12-15. Market-type comparisons ────────────────────────────────────────────

test("[12] moneyline comparison is price-only (no line) → best price identified", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // Spec game example: DK -145, MGM -150, FD -130 → FD best price.
  const rows = selection(
    { marketKey: "moneyline", marketClass: "game", category: "game", side: "home", line: null, playerName: null, providerPlayerId: "" },
    [
      { sportsbook: "draftkings", odds: -145 },
      { sportsbook: "betmgm", odds: -150 },
      { sportsbook: "fanduel", odds: -130 },
    ],
  );
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.consensusLine, null);
  assert.equal(it.lineRange, null);
  assert.equal(it.lineDiscrepancy, null);
  assert.equal(it.bestPrice.book, "fanduel");
  assert.equal(it.marketLabel, "Moneyline");
  assert.equal(it.selectionLabel, "HOU ML");
});

test("[13] spread comparison: both points and price surfaced", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection(
    { marketKey: "spread", marketClass: "game", category: "game", side: "home", playerName: null, providerPlayerId: "" },
    [
      { sportsbook: "draftkings", line: -3.5, odds: -110 },
      { sportsbook: "fanduel", line: -2.5, odds: -110 },
    ],
  );
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.marketLabel, "Spread");
  assert.equal(it.lineRange.spread, 1);
  assert.equal(it.category, "game");
});

test("[14] total comparison: total number + price separately", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection(
    { marketKey: "total", marketClass: "game", category: "game", side: "over", playerName: null, providerPlayerId: "" },
    [
      { sportsbook: "draftkings", line: 44.5, odds: -110 },
      { sportsbook: "fanduel", line: 45.5, odds: -105 },
    ],
  );
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.marketLabel, "Total");
  assert.equal(it.consensusLine, 45);
  assert.equal(it.selectionLabel, "OVER 45");
});

test("[15] player-prop comparison groups by player+market+side", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection(
    { marketKey: "recYds", marketClass: "player_prop", category: "receiving", playerName: "Ja'Marr Chase", providerPlayerId: "JC" },
    [
      { sportsbook: "draftkings", line: 77.5, odds: -115 },
      { sportsbook: "fanduel", line: 80.5, odds: -110 },
    ],
  );
  const it = buildDiscrepancyItems(rows, active, T0.getTime())[0];
  assert.equal(it.marketClass, "player_prop");
  assert.equal(it.playerName, "Ja'Marr Chase");
  assert.equal(it.marketLabel, "Receiving Yards");
  assert.equal(it.category, "receiving");
});

// ── 16-17. Median consensus / minimum 2-book requirement ─────────────────────

test("[16] median consensus is used (not mean)", async () => {
  const { median } = await engineP;
  assert.equal(median([1, 2, 100]), 2); // median resists the outlier
  assert.equal(median([77.5, 78.5, 79.5, 80.5]), 79); // even → mean of middles
});

test("[17] a single-book market is EXCLUDED from ranking", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const rows = selection({}, [{ sportsbook: "draftkings", line: 78.5, odds: -110 }]);
  const items = buildDiscrepancyItems(rows, active, T0.getTime());
  assert.equal(items.length, 0);
});

// ── 19. Stale timestamps ──────────────────────────────────────────────────────

test("[19] materially divergent book timestamps set staleWarning + dampen the score", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const fresh = new Date("2026-08-18T12:00:00Z");
  const stale = new Date("2026-08-17T00:00:00Z"); // ~36h older
  const rowsStale = selection({}, [
    { sportsbook: "draftkings", line: 77.5, odds: -110, lastUpdated: fresh },
    { sportsbook: "fanduel", line: 80.5, odds: -110, lastUpdated: stale },
  ]);
  const rowsFresh = selection({}, [
    { sportsbook: "draftkings", line: 77.5, odds: -110, lastUpdated: fresh },
    { sportsbook: "fanduel", line: 80.5, odds: -110, lastUpdated: fresh },
  ]);
  const s = buildDiscrepancyItems(rowsStale, active, fresh.getTime())[0];
  const f = buildDiscrepancyItems(rowsFresh, active, fresh.getTime())[0];
  assert.equal(s.staleWarning, true);
  assert.equal(f.staleWarning, false);
  assert.ok(s.normalizedScore < f.normalizedScore, "stale dampens, does not hide");
  assert.ok(s.normalizedScore > 0, "still ranked, just dampened");
});

// ── 20. Top-10 ranking ────────────────────────────────────────────────────────

test("[20] ranking is by normalized score desc; limit trims to Top-N per filter", async () => {
  const { buildDiscrepancyItems, applyDiscrepancyFilters } = await engineP;
  const all = [];
  // 15 distinct player-prop selections with increasing line spread → increasing score.
  for (let i = 0; i < 15; i++) {
    all.push(
      ...selection(
        { marketKey: "recYds", providerPlayerId: "P" + i, playerName: "Pl" + i },
        [
          { sportsbook: "draftkings", line: 70, odds: -110 },
          { sportsbook: "fanduel", line: 70 + (i + 1) * 0.5, odds: -110 },
        ],
      ),
    );
  }
  const items = buildDiscrepancyItems(all, active, T0.getTime());
  // Sorted descending.
  for (let i = 1; i < items.length; i++)
    assert.ok(items[i - 1].normalizedScore >= items[i].normalizedScore);
  const top10 = items.slice(0, 10);
  assert.equal(top10.length, 10);
  assert.equal(top10[0].providerPlayerId, "P14"); // largest spread ranks first
});

// ── 21. Market normalization (raw magnitude does not dominate) ────────────────

test("[21] normalization: a 2pt spread gap outranks a 2yd receiving-yards gap", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const spreadItem = buildDiscrepancyItems(
    selection(
      { marketKey: "spread", marketClass: "game", category: "game", side: "home", playerName: null, providerPlayerId: "" },
      [
        { sportsbook: "draftkings", line: -3, odds: -110 },
        { sportsbook: "fanduel", line: -1, odds: -110 },
      ],
    ),
    active,
    T0.getTime(),
  )[0];
  const recItem = buildDiscrepancyItems(
    selection(
      { marketKey: "recYds", providerPlayerId: "PX", playerName: "PX" },
      [
        { sportsbook: "draftkings", line: 78, odds: -110 },
        { sportsbook: "fanduel", line: 80, odds: -110 },
      ],
    ),
    active,
    T0.getTime(),
  )[0];
  // Same RAW spread of 2, but normalized against typical magnitude the spread
  // discrepancy is far larger (points precious vs yards cheap).
  assert.equal(spreadItem.lineRange.spread, 2);
  assert.equal(recItem.lineRange.spread, 2);
  assert.ok(spreadItem.normalizedScore > recItem.normalizedScore);
});

// ── Filters (spec #22 is FE, but server-side filtering is BE) ─────────────────

test("[filters] category / type / book filters are applied server-side before limit", async () => {
  const { buildDiscrepancyItems, applyDiscrepancyFilters } = await engineP;
  const rows = [
    ...selection(
      { marketKey: "spread", marketClass: "game", category: "game", side: "home", playerName: null, providerPlayerId: "", providerEventId: "E1" },
      [
        { sportsbook: "draftkings", line: -3, odds: -110 },
        { sportsbook: "fanduel", line: -2, odds: -110 },
      ],
    ),
    ...selection(
      { marketKey: "recYds", category: "receiving", providerPlayerId: "PR", playerName: "PR", providerEventId: "E1" },
      [
        { sportsbook: "betmgm", line: 78.5, odds: -120 },
        { sportsbook: "bet365", line: 78.5, odds: -105 },
      ],
    ),
    ...selection(
      { marketKey: "rushYds", category: "rushing", providerPlayerId: "RU", playerName: "RU", providerEventId: "E1" },
      [
        { sportsbook: "draftkings", line: 40.5, odds: -110 },
        { sportsbook: "fanduel", line: 44.5, odds: -110 },
      ],
    ),
  ];
  const all = buildDiscrepancyItems(rows, active, T0.getTime());
  // category=game
  const g = applyDiscrepancyFilters(all, { category: "game" });
  assert.ok(g.every((i) => i.category === "game"));
  assert.ok(g.length === 1);
  // category=rushing
  const ru = applyDiscrepancyFilters(all, { category: "rushing" });
  assert.ok(ru.every((i) => i.category === "rushing"));
  // type=price → only items that HAVE a price dimension (identical-line recYds)
  const priceOnly = applyDiscrepancyFilters(all, { type: "price" });
  assert.ok(priceOnly.every((i) => i.discrepancyType === "price" || i.discrepancyType === "both"));
  assert.ok(priceOnly.some((i) => i.marketKey === "recYds"));
  // book filter: only items containing bet365
  const b = applyDiscrepancyFilters(all, { book: "bet365" });
  assert.ok(b.every((i) => i.books.some((q) => q.book === "bet365")));
  assert.equal(b.length, 1);
});

// ── FIX 1: zero-discrepancy selections are never ranked / Top-N not padded ───

test("[fix1] N-book all-identical selection is excluded; Top-N is not padded with zeros", async () => {
  const { buildDiscrepancyItems, applyDiscrepancyFilters } = await engineP;
  // One MATERIAL selection + three all-identical (zero-discrepancy) selections.
  const rows = [
    ...selection(
      { marketKey: "recYds", providerPlayerId: "REAL", playerName: "Real", providerEventId: "E1" },
      [
        { sportsbook: "draftkings", line: 77.5, odds: -110 },
        { sportsbook: "fanduel", line: 80.5, odds: -110 },
      ],
    ),
  ];
  for (let i = 0; i < 3; i++) {
    rows.push(
      ...selection(
        { marketKey: "recYds", providerPlayerId: "ZERO" + i, playerName: "Zero" + i, providerEventId: "E1" },
        [
          { sportsbook: "draftkings", line: 50.5, odds: -110 },
          { sportsbook: "betmgm", line: 50.5, odds: -110 },
          { sportsbook: "fanduel", line: 50.5, odds: -110 },
        ],
      ),
    );
  }
  const items = buildDiscrepancyItems(rows, active, T0.getTime());
  assert.equal(items.length, 1, "only the material selection is returned");
  assert.equal(items[0].providerPlayerId, "REAL");
  // Even asking for Top-10, we never fabricate zero-score filler.
  const top = applyDiscrepancyFilters(items, {}).slice(0, 10);
  assert.equal(top.length, 1);
  assert.ok(top.every((i) => i.normalizedScore > 0));
});

// ── FIX 2: deterministic tied-line-group price scoring (row-order invariant) ─

test("[fix2] tied line groups → identical output regardless of DB row order", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // Two equally represented lines (78.5 x2, 79.5 x2). The 78.5 group has a
  // material price gap; the 79.5 group is flat. The dominant-group rule must
  // pick the SAME group (78.5 is closer to the median 79.0? both are 0.5 away →
  // tiebreak to the LOWEST line = 78.5) regardless of input order.
  const base = { marketKey: "recYds", providerPlayerId: "PT", playerName: "PT" };
  const quotes = [
    { sportsbook: "draftkings", line: 78.5, odds: -120 },
    { sportsbook: "betmgm", line: 78.5, odds: 110 },
    { sportsbook: "fanduel", line: 79.5, odds: -110 },
    { sportsbook: "bet365", line: 79.5, odds: -110 },
  ];
  const order1 = buildDiscrepancyItems(selection(base, quotes), active, T0.getTime())[0];
  const shuffled = [quotes[3], quotes[1], quotes[0], quotes[2]];
  const order2 = buildDiscrepancyItems(selection(base, shuffled), active, T0.getTime())[0];
  // Deterministic: same score, same priceDiscrepancy, same best/worst price.
  assert.equal(order1.normalizedScore, order2.normalizedScore);
  assert.equal(order1.priceDiscrepancy, order2.priceDiscrepancy);
  assert.deepEqual(order1.bestPrice, order2.bestPrice);
  assert.deepEqual(order1.worstPrice, order2.worstPrice);
  // And the chosen group is the 78.5 group (the one with a real gap).
  assert.ok(order1.priceDiscrepancy > 0);
  assert.equal(order1.bestPrice.line, 78.5);
});

test("[fix2b] bestPrice and priceDiscrepancy use the SAME group (consistency)", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // 78.5 group has 3 books (dominant by count); 80.5 has 1. Best price + score
  // both come from the 78.5 group.
  const it = buildDiscrepancyItems(
    selection(
      { marketKey: "recYds", providerPlayerId: "PD", playerName: "PD" },
      [
        { sportsbook: "draftkings", line: 78.5, odds: -120 },
        { sportsbook: "betmgm", line: 78.5, odds: -110 },
        { sportsbook: "fanduel", line: 78.5, odds: 100 },
        { sportsbook: "bet365", line: 80.5, odds: -110 },
      ],
    ),
    active,
    T0.getTime(),
  )[0];
  assert.equal(it.bestPrice.line, 78.5);
  assert.equal(it.bestPrice.book, "fanduel");
  assert.ok(it.priceDiscrepancy > 0);
});

// ── FIX 3: distribution-aware line score (outlier vs split, same extrema) ────

test("[fix3a] a lone outlier scores DIFFERENTLY from an evenly split market with same extrema", async () => {
  const { buildDiscrepancyItems } = await engineP;
  // Both have extrema 78..82 (spread 4). Outlier: [78,78,82] (median 78, maxDev 4).
  // Split:   [78,80,82] (median 80, maxDev 2). Distribution-aware scoring makes
  // them differ; the outlier (one book far from consensus) scores higher.
  const outlier = buildDiscrepancyItems(
    selection(
      { marketKey: "recYds", providerPlayerId: "OUT", playerName: "Out" },
      [
        { sportsbook: "draftkings", line: 78, odds: -110 },
        { sportsbook: "betmgm", line: 78, odds: -110 },
        { sportsbook: "fanduel", line: 82, odds: -110 },
      ],
    ),
    active,
    T0.getTime(),
  )[0];
  const split = buildDiscrepancyItems(
    selection(
      { marketKey: "recYds", providerPlayerId: "SPL", playerName: "Spl" },
      [
        { sportsbook: "draftkings", line: 78, odds: -110 },
        { sportsbook: "betmgm", line: 80, odds: -110 },
        { sportsbook: "fanduel", line: 82, odds: -110 },
      ],
    ),
    active,
    T0.getTime(),
  )[0];
  assert.equal(outlier.lineRange.spread, 4);
  assert.equal(split.lineRange.spread, 4);
  assert.notEqual(outlier.normalizedScore, split.normalizedScore);
  assert.ok(outlier.normalizedScore > split.normalizedScore);
});

test("[fix3b] tied-line-group ranking is stable across runs (no row-order drift)", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const base = { marketKey: "recYds", providerPlayerId: "PS", playerName: "PS" };
  const quotes = [
    { sportsbook: "draftkings", line: 60.5, odds: -125 },
    { sportsbook: "betmgm", line: 60.5, odds: 115 },
    { sportsbook: "fanduel", line: 61.5, odds: -120 },
    { sportsbook: "bet365", line: 61.5, odds: 100 },
  ];
  const runs = [];
  for (let i = 0; i < 5; i++) {
    // Rotate the row order each run.
    const rotated = quotes.slice(i % 4).concat(quotes.slice(0, i % 4));
    runs.push(buildDiscrepancyItems(selection(base, rotated), active, T0.getTime())[0].normalizedScore);
  }
  assert.ok(runs.every((s) => s === runs[0]), "score is identical every run");
});

// ── 24. No season-long data contamination (structural) ───────────────────────

test("[24] the engine imports ONLY weekly modules; never season-long tables", async () => {
  const src = readFileSync(path.join(SRC, "weeklyDiscrepancy.ts"), "utf8");
  assert.ok(src.includes("weeklyOddsLinesTable") || src.includes("readWeeklyRows"), "reads weekly data");
  assert.ok(!src.includes("playerPropLinesTable"), "must not touch season-long table object");
  assert.ok(!src.includes("player_prop_lines"), "must not reference season-long table");
  assert.ok(!/scope.*season/.test(src), "must not query the season scope");
});

// ── Contract: selection tuple preserved for Milestone 4 parlay builder ────────

test("[contract] each item preserves the normalized selection tuple for M4", async () => {
  const { buildDiscrepancyItems } = await engineP;
  const it = buildDiscrepancyItems(
    selection({}, [
      { sportsbook: "draftkings", line: 78.5, odds: -120 },
      { sportsbook: "fanduel", line: 78.5, odds: 105 },
    ]),
    active,
    T0.getTime(),
  )[0];
  // eventId / marketKey / selection / and per-book line+odds all present.
  assert.equal(typeof it.eventId, "string");
  assert.equal(it.marketKey, "recYds");
  assert.ok(["over", "under", "home", "away"].includes(it.selection));
  assert.ok(it.books.every((b) => typeof b.book === "string" && typeof b.odds === "number"));
  assert.ok(it.id.length > 0);
});

// ── getDiscrepancies() end-to-end (DB-fed rows, honest status + filter+limit) ─

test("[e2e-live] getDiscrepancies serves ranked items with board-consistent status", async () => {
  const { getDiscrepancies } = await engineP;
  // Fresh rows → status 'live'.
  const now = Date.now();
  const fresh = new Date(now - 30 * 60 * 1000); // 30 min ago
  globalThis.__discRows = [
    ...selection(
      { marketKey: "spread", marketClass: "game", category: "game", side: "home", playerName: null, providerPlayerId: "", providerEventId: "E1" },
      [
        { sportsbook: "draftkings", line: -3, odds: -110, lastUpdated: fresh, fetchedAt: fresh, eventStart: new Date(now + 3 * 86400000), week: 2, weekType: "preseason" },
        { sportsbook: "fanduel", line: -1, odds: -110, lastUpdated: fresh, fetchedAt: fresh, eventStart: new Date(now + 3 * 86400000), week: 2, weekType: "preseason" },
      ],
    ),
  ];
  const res = await getDiscrepancies({ category: "all", type: "all", book: "all", limit: 10 });
  assert.equal(res.status, "live");
  assert.ok(res.items.length >= 1);
  assert.equal(typeof res.freshnessThresholdHours, "number");
  assert.equal(res.items[0].marketKey, "spread");
  delete globalThis.__discRows;
});

test("[e2e-empty] a filtered-out category returns empty-but-honest (still live)", async () => {
  const { getDiscrepancies } = await engineP;
  const now = Date.now();
  const fresh = new Date(now - 30 * 60 * 1000);
  globalThis.__discRows = selection(
    { marketKey: "spread", marketClass: "game", category: "game", side: "home", playerName: null, providerPlayerId: "", providerEventId: "E1" },
    [
      { sportsbook: "draftkings", line: -3, odds: -110, lastUpdated: fresh, fetchedAt: fresh, eventStart: new Date(now + 3 * 86400000), week: 2, weekType: "preseason" },
      { sportsbook: "fanduel", line: -1, odds: -110, lastUpdated: fresh, fetchedAt: fresh, eventStart: new Date(now + 3 * 86400000), week: 2, weekType: "preseason" },
    ],
  );
  // Ask for passing props when only game markets exist → empty, but live+honest.
  const res = await getDiscrepancies({ category: "passing" });
  assert.equal(res.status, "live");
  assert.equal(res.items.length, 0);
  delete globalThis.__discRows;
});
