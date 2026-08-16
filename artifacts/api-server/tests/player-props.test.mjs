// Pure-function unit tests for the player-props pipeline. Run with:
//   node --test tests/player-props.test.mjs
// TS sources are bundled on the fly via esbuild (stubbing DB/logger deps).

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, "..", "src", "lib", "playerProps");

// Bundle a playerProps TS module, stubbing DB + logger so no runtime deps are
// needed. canonicalPlayers / config / consensus / matching / csvUpload / parse
// are all pure and get bundled in.
async function loadModule(entry) {
  const outdir = mkdtempSync(path.join(tmpdir(), "props-test-"));
  const outfile = path.join(outdir, "mod.mjs");
  await build({
    entryPoints: [path.join(SRC, entry)],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    plugins: [
      {
        name: "stub-deps",
        setup(b) {
          b.onResolve({ filter: /@workspace\/db/ }, () => ({
            path: "db-stub",
            namespace: "stub",
          }));
          b.onResolve({ filter: /\/logger(\.js)?$/ }, () => ({
            path: "logger-stub",
            namespace: "stub",
          }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "db-stub")
              return {
                contents:
                  "export const db={};export const playerPropLinesTable={};export const playerPropUnmatchedTable={};",
                loader: "js",
              };
            return {
              contents:
                "export const logger={info(){},warn(){},error(){}};",
              loader: "js",
            };
          });
        },
      },
    ],
  });
  return import(outfile);
}

const matchingP = loadModule("matching.ts");
const consensusP = loadModule("consensus.ts");
const csvP = loadModule("csvUpload.ts");
const configP = loadModule("config.ts");
const refreshP = loadModule("refresh.ts");
const parseP = loadModule("parse.ts");

// Bundle scheduler.ts with refresh.js stubbed so we can assert scheduling
// behavior (no DB / no network). The stub records calls on globalThis so the
// bundled module and the test share the same counters.
async function loadScheduler() {
  const outdir = mkdtempSync(path.join(tmpdir(), "props-sched-"));
  const outfile = path.join(outdir, "sched.mjs");
  await build({
    entryPoints: [path.join(SRC, "scheduler.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    plugins: [
      {
        name: "stub-refresh",
        setup(b) {
          b.onResolve({ filter: /\/logger(\.js)?$/ }, () => ({
            path: "logger-stub",
            namespace: "stub",
          }));
          b.onResolve({ filter: /\/refresh(\.js)?$/ }, () => ({
            path: "refresh-stub",
            namespace: "stub",
          }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "logger-stub")
              return { contents: "export const logger={info(){},warn(){},error(){}};", loader: "js" };
            return {
              contents: `
                globalThis.__refreshCalls = globalThis.__refreshCalls || [];
                globalThis.__seedCalls = globalThis.__seedCalls || 0;
                let resolveNext;
                globalThis.__blockRefresh = false;
                export async function refreshPlayerProps(){
                  globalThis.__refreshCalls.push(Date.now());
                  if (globalThis.__blockRefresh) {
                    await new Promise((r)=>{ resolveNext = r; });
                  }
                  return { rows: 0 };
                }
                globalThis.__releaseRefresh = function(){ resolveNext && resolveNext(); };
                export async function seedIfEmpty(){ globalThis.__seedCalls++; return 0; }
              `,
              loader: "js",
            };
          });
        },
      },
    ],
  });
  return import(outfile);
}
const schedulerP = loadScheduler();

// Bundle refresh.ts with a spy DB + spy drizzle-orm so getBookAvailability's
// query predicates and row mapping can be asserted without a real database.
// The spy `db.select().from().where().groupBy()` returns a scriptable result
// set (globalThis.__availRows) and records the eq() predicates it was given
// (globalThis.__eqCalls) so we can assert scope='season' filtering.
async function loadRefreshSpy() {
  const outdir = mkdtempSync(path.join(tmpdir(), "props-refresh-spy-"));
  const outfile = path.join(outdir, "mod.mjs");
  await build({
    entryPoints: [path.join(SRC, "refresh.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    plugins: [
      {
        name: "spy-deps",
        setup(b) {
          b.onResolve({ filter: /@workspace\/db/ }, () => ({ path: "db-spy", namespace: "stub" }));
          b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: "drizzle-spy", namespace: "stub" }));
          b.onResolve({ filter: /\/logger(\.js)?$/ }, () => ({ path: "logger-stub", namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "logger-stub")
              return { contents: "export const logger={info(){},warn(){},error(){}};", loader: "js" };
            if (args.path === "drizzle-spy")
              return {
                contents: `
                  globalThis.__eqCalls = globalThis.__eqCalls || [];
                  export function eq(col, val){ globalThis.__eqCalls.push({ col: col && col.__name, val }); return { __eq: [col && col.__name, val] }; }
                  export function and(...xs){ return { __and: xs }; }
                  export function sql(){ return { __sql: true }; }
                  sql.raw = () => ({ __sql: true });
                `,
                loader: "js",
              };
            // db-spy: chainable query builder honoring globalThis.__availRows.
            return {
              contents: `
                const named = (n) => new Proxy({ __name: n }, { get: (t, p) => (p in t ? t[p] : { __name: p }) });
                export const playerPropLinesTable = new Proxy({}, { get: (_t, p) => named(String(p)) });
                export const playerPropUnmatchedTable = new Proxy({}, { get: (_t, p) => named(String(p)) });
                function builder(){
                  const b = {
                    select(){ return b; },
                    from(){ return b; },
                    where(){ return b; },
                    groupBy(){ return Promise.resolve(globalThis.__availRows || []); },
                    insert(){ return b; },
                    values(){ return Promise.resolve(); },
                  };
                  return b;
                }
                export const db = builder();
              `,
              loader: "js",
            };
          });
        },
      },
    ],
  });
  return import(outfile);
}
const refreshSpyP = loadRefreshSpy();

// ── Matching / name normalization ────────────────────────────────────────────

test("normalizeName strips suffixes, punctuation, accents", async () => {
  const { normalizeName } = await matchingP;
  assert.equal(normalizeName("Christian McCaffrey III"), "christianmccaffrey");
  assert.equal(normalizeName("Amon-Ra St. Brown"), "amonrastbrown");
  assert.equal(normalizeName("Travis Etienne Jr."), "travisetienne");
  assert.equal(normalizeName("D'Andre Swift"), "dandreswift");
});

test("matchPlayer matches 'McCaffrey III' to Christian McCaffrey", async () => {
  const { matchPlayer } = await matchingP;
  const r = matchPlayer("Christian McCaffrey III");
  assert.ok(r.matched, r.reason);
  assert.equal(r.matched.name, "Christian McCaffrey");
  assert.equal(r.matched.team, "SF");
  assert.equal(r.matched.position, "RB");
});

test("matchPlayer matches 'C. McCaffrey' initial shape", async () => {
  const { matchPlayer } = await matchingP;
  const r = matchPlayer("C. McCaffrey");
  assert.ok(r.matched, r.reason);
  assert.equal(r.matched.name, "Christian McCaffrey");
});

test("matchPlayer returns null with reason for unknown name", async () => {
  const { matchPlayer } = await matchingP;
  const r = matchPlayer("Totally Fake Player");
  assert.equal(r.matched, null);
  assert.match(r.reason, /no canonical match/);
});

test("buildPlayerKey is stable normalized name|team|pos", async () => {
  const { buildPlayerKey } = await matchingP;
  assert.equal(
    buildPlayerKey("Christian McCaffrey", "SF", "RB"),
    "christianmccaffrey|SF|RB",
  );
});

// ── Consensus math ───────────────────────────────────────────────────────────

test("median handles odd count", async () => {
  const { median } = await consensusP;
  assert.equal(median([1250.5, 1275.5, 1249.5]), 1250.5);
  assert.equal(median([3]), 3);
});

test("median handles even count (avg of middle two)", async () => {
  const { median } = await consensusP;
  assert.equal(median([10, 20, 30, 40]), 25);
  assert.equal(median([1, 2]), 1.5);
});

test("computeConsensus reports consensus/best/worst/bookCount", async () => {
  const { computeConsensus } = await consensusP;
  const books = [
    { sportsbook: "DraftKings", line: 1250.5, overOdds: -110, underOdds: -110, lastUpdated: "x", source: "seed" },
    { sportsbook: "FanDuel", line: 1275.5, overOdds: -110, underOdds: -110, lastUpdated: "x", source: "seed" },
    { sportsbook: "BetMGM", line: 1249.5, overOdds: -110, underOdds: -110, lastUpdated: "x", source: "seed" },
  ];
  const c = computeConsensus(books);
  assert.equal(c.consensus, 1250.5);
  assert.equal(c.best, 1275.5);
  assert.equal(c.worst, 1249.5);
  assert.equal(c.bookCount, 3);
});

test("computeConsensus with a single book", async () => {
  const { computeConsensus } = await consensusP;
  const c = computeConsensus([
    { sportsbook: "DraftKings", line: 88.5, overOdds: -110, underOdds: -110, lastUpdated: "x", source: "seed" },
  ]);
  assert.equal(c.consensus, 88.5);
  assert.equal(c.best, 88.5);
  assert.equal(c.worst, 88.5);
  assert.equal(c.bookCount, 1);
});

test("deriveSourceMode: seed-only, live-only, mixed, admin", async () => {
  const { deriveSourceMode } = await consensusP;
  assert.equal(deriveSourceMode(["seed", "seed"]), "seed");
  assert.equal(deriveSourceMode(["odds_api"]), "live");
  assert.equal(deriveSourceMode(["odds_api", "seed"]), "mixed");
  assert.equal(deriveSourceMode(["admin_upload", "seed"]), "mixed");
  assert.equal(deriveSourceMode([]), "seed");
});

// ── Market key normalization ─────────────────────────────────────────────────

test("normalizeMarketKey maps aliases and rejects unknowns", async () => {
  const { normalizeMarketKey } = await configP;
  assert.equal(normalizeMarketKey("player_pass_yds"), "passYds");
  assert.equal(normalizeMarketKey("Passing Yards"), "passYds");
  assert.equal(normalizeMarketKey("rushYds"), "rushYds");
  assert.equal(normalizeMarketKey("receptions"), "receptions");
  assert.equal(normalizeMarketKey("rec_tds"), "recTds");
  assert.equal(normalizeMarketKey("interceptions"), "passInts");
  assert.equal(normalizeMarketKey("targets"), "recTargets");
  assert.equal(normalizeMarketKey("field_goals"), null);
});

test("isMarketKey guards the normalized union", async () => {
  const { isMarketKey } = await configP;
  assert.equal(isMarketKey("passYds"), true);
  assert.equal(isMarketKey("nonsense"), false);
});

// ── CSV upload validation ────────────────────────────────────────────────────

const HEADER = "name,team,position,market,sportsbook,line,over_odds,under_odds";

test("parseCsvUpload accepts a valid row", async () => {
  const { parseCsvUpload } = await csvP;
  const csv = `${HEADER}\nChristian McCaffrey,SF,RB,rushYds,DraftKings,1250.5,-110,-110`;
  const { rows, errors } = parseCsvUpload(csv, new Date("2026-08-17T00:00:00Z"));
  assert.equal(errors.length, 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rawName, "Christian McCaffrey");
  assert.equal(rows[0].market, "rushYds");
  assert.equal(rows[0].line, 1250.5);
  assert.equal(rows[0].overOdds, -110);
});

test("parseCsvUpload allows null odds", async () => {
  const { parseCsvUpload } = await csvP;
  const csv = `${HEADER}\nJustin Jefferson,MIN,WR,recYds,FanDuel,1425.5,,`;
  const { rows, errors } = parseCsvUpload(csv, new Date());
  assert.equal(errors.length, 0);
  assert.equal(rows[0].overOdds, null);
  assert.equal(rows[0].underOdds, null);
});

test("parseCsvUpload rejects bad market, position, and line with itemized errors", async () => {
  const { parseCsvUpload } = await csvP;
  const csv = [
    HEADER,
    "Good Player,SF,RB,rushYds,DraftKings,100.5,-110,-110",
    "Bad Market,SF,RB,fieldGoals,DraftKings,10.5,-110,-110",
    "Bad Pos,SF,K,rushYds,DraftKings,10.5,-110,-110",
    "Bad Line,SF,RB,rushYds,DraftKings,notanumber,-110,-110",
  ].join("\n");
  const { rows, errors } = parseCsvUpload(csv, new Date());
  assert.equal(rows.length, 1); // only the good row
  assert.equal(errors.length, 3);
  assert.match(errors.find((e) => e.line === 2).errors.join(), /market/);
  assert.match(errors.find((e) => e.line === 3).errors.join(), /position/);
  assert.match(errors.find((e) => e.line === 4).errors.join(), /line/);
});

test("parseCsvUpload rejects a wrong header", async () => {
  const { parseCsvUpload } = await csvP;
  const csv = "name,team,pos\nX,SF,RB";
  const { rows, errors } = parseCsvUpload(csv, new Date());
  assert.equal(rows.length, 0);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].line, 0);
  assert.match(errors[0].errors.join(), /header/);
});

test("parseCsvUpload flags wrong column count", async () => {
  const { parseCsvUpload } = await csvP;
  const csv = `${HEADER}\nX,SF,RB,rushYds,DraftKings,100.5`;
  const { rows, errors } = parseCsvUpload(csv, new Date());
  assert.equal(rows.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0].errors.join(), /columns/);
});

// ── Admin upload: matched vs unmatched rows ──────────────────────────────────

const NOW = new Date("2026-08-17T00:00:00Z");

function adminRow(overrides) {
  return {
    rawName: "Some Player",
    team: "SF",
    position: "RB",
    market: "rushYds",
    sportsbook: "DraftKings",
    line: 1000.5,
    overOdds: -110,
    underOdds: -110,
    lastUpdated: NOW,
    ...overrides,
  };
}

test("buildAdminInsertRows matches a known player and produces no unmatched", async () => {
  const { buildAdminInsertRows } = await refreshP;
  const { lines, unmatched } = buildAdminInsertRows([
    adminRow({ rawName: "Christian McCaffrey", team: "SF", position: "RB" }),
  ]);
  assert.equal(unmatched.length, 0);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].displayName, "Christian McCaffrey");
  assert.equal(lines[0].playerKey, "christianmccaffrey|SF|RB");
  assert.equal(lines[0].source, "admin_upload");
});

test("buildAdminInsertRows persists unmatched rows keyed by supplied team/pos and records reason", async () => {
  const { buildAdminInsertRows } = await refreshP;
  const { lines, unmatched } = buildAdminInsertRows([
    adminRow({
      rawName: "Totally Fake Player",
      team: "NE",
      position: "WR",
      market: "recYds",
      sportsbook: "FanDuel",
    }),
  ]);
  // Row is still stored (not dropped)...
  assert.equal(lines.length, 1);
  assert.equal(lines[0].source, "admin_upload");
  assert.equal(lines[0].displayName, "Totally Fake Player");
  // ...keyed by the SUPPLIED team/position (not name-only), retaining them.
  assert.equal(lines[0].playerKey, "totallyfakeplayer|NE|WR");
  assert.equal(lines[0].position, "WR");
  assert.equal(lines[0].nflTeam, "NE");
  // ...and recorded for admin visibility.
  assert.equal(unmatched.length, 1);
  assert.deepEqual(unmatched[0], {
    rawName: "Totally Fake Player",
    sportsbook: "FanDuel",
    market: "recYds",
    season: 2026,
    reason: "admin_upload_no_canonical_match",
  });
});

test("buildAdminInsertRows handles a mixed batch (matched + unmatched)", async () => {
  const { buildAdminInsertRows } = await refreshP;
  const { lines, unmatched } = buildAdminInsertRows([
    adminRow({ rawName: "Justin Jefferson", team: "MIN", position: "WR", market: "recYds" }),
    adminRow({ rawName: "Nobody At All", team: "NYJ", position: "TE", market: "recTds" }),
  ]);
  assert.equal(lines.length, 2);
  assert.equal(unmatched.length, 1);
  assert.equal(unmatched[0].rawName, "Nobody At All");
  assert.equal(unmatched[0].reason, "admin_upload_no_canonical_match");
});

// ── Sportsbook registry (spec 1 / 10) ────────────────────────────────────────

test("SPORTSBOOKS registers DraftKings, BetMGM, bet365, and FanDuel", async () => {
  const { SPORTSBOOKS } = await configP;
  const keys = SPORTSBOOKS.map((b) => b.key);
  assert.deepEqual(
    [...keys].sort(),
    ["bet365", "betmgm", "draftkings", "fanduel"].sort(),
  );
  // FanDuel is registered (spec 10) even without season markets.
  assert.ok(SPORTSBOOKS.some((b) => b.key === "fanduel" && b.title === "FanDuel"));
});

// ── FanDuel provider registered + unavailable (spec 16 item 13) ──────────────

test("computeBookAvailability marks FanDuel unavailable when it has no live rows", async () => {
  const { computeBookAvailability } = await refreshP;
  // Live rows exist for DK/BetMGM/bet365 but NOT FanDuel.
  const books = computeBookAvailability([
    { sportsbook: "DraftKings", liveRowCount: 120, livePlayerCount: 60, lastUpdated: "2026-08-17T05:00:00Z" },
    { sportsbook: "BetMGM", liveRowCount: 118, livePlayerCount: 59, lastUpdated: "2026-08-17T05:00:00Z" },
    { sportsbook: "bet365", liveRowCount: 90, livePlayerCount: 45, lastUpdated: "2026-08-17T05:00:00Z" },
  ]);
  // All four registered books are present (FanDuel still shown).
  assert.equal(books.length, 4);
  const fd = books.find((b) => b.key === "fanduel");
  assert.ok(fd, "FanDuel must remain registered");
  assert.equal(fd.available, false);
  assert.equal(fd.liveRowCount, 0);
  assert.equal(fd.livePlayerCount, 0);
  assert.equal(fd.lastUpdated, null);
  assert.match(fd.note, /FanDuel — unavailable until markets appear/);
  // The live books report available with a distinct-player count.
  const dk = books.find((b) => b.key === "draftkings");
  assert.equal(dk.available, true);
  assert.equal(dk.livePlayerCount, 60);
  assert.equal(books.find((b) => b.key === "bet365").available, true);
  assert.equal(books.find((b) => b.key === "bet365").livePlayerCount, 45);
});

test("computeBookAvailability reports every registered book even with zero live data", async () => {
  const { computeBookAvailability } = await refreshP;
  const books = computeBookAvailability([]);
  assert.deepEqual(
    books.map((b) => b.key).sort(),
    ["bet365", "betmgm", "draftkings", "fanduel"].sort(),
  );
  assert.ok(books.every((b) => b.available === false));
});

test("getBookAvailability filters on scope='season' (weekly rows excluded)", async () => {
  const { getBookAvailability } = await refreshSpyP;
  globalThis.__eqCalls = [];
  // Simulate the DB returning only the season-long aggregate (the SQL scope
  // predicate already excluded weekly rows server-side).
  globalThis.__availRows = [
    { sportsbook: "DraftKings", liveRowCount: 100, livePlayerCount: 50, lastUpdated: new Date("2026-08-17T05:00:00Z") },
  ];
  const books = await getBookAvailability(2026);
  // The query must have applied a scope='season' equality predicate.
  const scopeEq = globalThis.__eqCalls.find((c) => c.col === "scope");
  assert.ok(scopeEq, "getBookAvailability must filter on the scope column");
  assert.equal(scopeEq.val, "season");
  // And it must also filter live (odds_api) + the season.
  assert.ok(globalThis.__eqCalls.some((c) => c.col === "source" && c.val === "odds_api"));
  assert.ok(globalThis.__eqCalls.some((c) => c.col === "season" && c.val === 2026));
  // Mapping still works: DraftKings available, FanDuel unavailable.
  const dk = books.find((b) => b.key === "draftkings");
  assert.equal(dk.available, true);
  assert.equal(dk.liveRowCount, 100);
  assert.equal(dk.livePlayerCount, 50); // distinct-player count surfaced
  assert.equal(books.find((b) => b.key === "fanduel").available, false);
  assert.equal(books.find((b) => b.key === "fanduel").livePlayerCount, 0);
});

// ── Per-book ingestion parse (spec 16 items 10–13, 16) ───────────────────────

// Build a provider event carrying a single player-prop market for one book.
function propEvent(bookKey, bookTitle, playerName, marketKey, line, lastUpdate) {
  return {
    id: "evt1",
    sport_key: "americanfootball_nfl",
    commence_time: "2026-09-01T00:00:00Z",
    home_team: null,
    away_team: null,
    bookmakers: [
      {
        key: bookKey,
        title: bookTitle,
        last_update: lastUpdate,
        markets: [
          {
            key: marketKey,
            last_update: lastUpdate,
            outcomes: [
              { name: "Over", description: playerName, price: -110, point: line },
              { name: "Under", description: playerName, price: -110, point: line },
            ],
          },
        ],
      },
    ],
  };
}

test("parsePropEvents ingests BetMGM season lines with player name + market", async () => {
  const { parsePropEvents } = await parseP;
  const rows = parsePropEvents([
    propEvent("betmgm", "BetMGM", "Ja'Marr Chase", "player_reception_yds", 1350.5, "2026-08-17T05:00:00Z"),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sportsbook, "BetMGM");
  assert.equal(rows[0].rawName, "Ja'Marr Chase");
  assert.equal(rows[0].market, "recYds");
  assert.equal(rows[0].line, 1350.5);
  assert.equal(rows[0].overOdds, -110);
  assert.equal(rows[0].underOdds, -110);
});

test("parsePropEvents ingests DraftKings season lines", async () => {
  const { parsePropEvents } = await parseP;
  const rows = parsePropEvents([
    propEvent("draftkings", "DraftKings", "Josh Allen", "player_pass_yds", 4650.5, "2026-08-17T05:00:00Z"),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sportsbook, "DraftKings");
  assert.equal(rows[0].market, "passYds");
  assert.equal(rows[0].line, 4650.5);
});

test("parsePropEvents ingests bet365 season lines", async () => {
  const { parsePropEvents } = await parseP;
  const rows = parsePropEvents([
    propEvent("bet365", "bet365", "Christian McCaffrey", "player_rush_yds", 1275.5, "2026-08-17T05:00:00Z"),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sportsbook, "bet365");
  assert.equal(rows[0].market, "rushYds");
});

test("parsePropEvents preserves the provider timestamp per book", async () => {
  const { parsePropEvents } = await parseP;
  const ts = "2026-08-17T05:30:00Z";
  const rows = parsePropEvents([
    propEvent("draftkings", "DraftKings", "Bijan Robinson", "player_rush_yds", 1180.5, ts),
  ]);
  assert.equal(rows[0].lastUpdated.toISOString(), new Date(ts).toISOString());
});

test("parsePropEvents ignores books not in the registry", async () => {
  const { parsePropEvents } = await parseP;
  const rows = parsePropEvents([
    propEvent("pinnacle", "Pinnacle", "Some Player", "player_pass_yds", 4000.5, "2026-08-17T05:00:00Z"),
  ]);
  assert.equal(rows.length, 0);
});

// ── Multi-book & one-book consensus (spec 16 items 17–18) ────────────────────

function book(sportsbook, line, source = "odds_api", ts = "2026-08-17T05:00:00Z") {
  return { sportsbook, line, overOdds: -110, underOdds: -110, lastUpdated: ts, source };
}

test("multi-book consensus across BetMGM/DraftKings/bet365/FanDuel", async () => {
  const { computeConsensus } = await consensusP;
  const c = computeConsensus([
    book("BetMGM", 1350.5),
    book("DraftKings", 1325.5),
    book("bet365", 1310.5),
    book("FanDuel", 1375.5),
  ]);
  assert.equal(c.bookCount, 4);
  assert.equal(c.best, 1375.5);
  assert.equal(c.worst, 1310.5);
  // median of 4 = avg of middle two (1325.5, 1350.5) = 1338
  assert.equal(c.consensus, 1338);
});

test("one-book market reports bookCount 1", async () => {
  const { computeConsensus } = await consensusP;
  const c = computeConsensus([book("DraftKings", 1250.5)]);
  assert.equal(c.bookCount, 1);
  assert.equal(c.consensus, 1250.5);
  assert.equal(c.best, 1250.5);
  assert.equal(c.worst, 1250.5);
});

// ── Source precedence (spec 11 / spec 16 item 20) ────────────────────────────

test("selectSourceTier: live (odds_api) supersedes admin_upload and seed", async () => {
  const { selectSourceTier } = await consensusP;
  const sel = selectSourceTier([
    book("DraftKings", 1350.5, "odds_api"),
    book("BetMGM", 9999.5, "admin_upload"),
    book("bet365", 1.5, "seed"),
  ]);
  assert.equal(sel.tier, "odds_api");
  assert.equal(sel.books.length, 1);
  assert.equal(sel.books[0].source, "odds_api");
});

test("selectSourceTier: admin_upload (workbook) used only when no live rows", async () => {
  const { selectSourceTier } = await consensusP;
  const sel = selectSourceTier([
    book("BetMGM", 1200.5, "admin_upload"),
    book("bet365", 1.5, "seed"),
  ]);
  assert.equal(sel.tier, "admin_upload");
  assert.equal(sel.books.length, 1);
});

test("selectSourceTier: seed used only as last resort", async () => {
  const { selectSourceTier } = await consensusP;
  const sel = selectSourceTier([book("DraftKings", 1000.5, "seed")]);
  assert.equal(sel.tier, "seed");
});

test("computeConsensus never blends workbook lines into a market with live rows", async () => {
  const { computeConsensus } = await consensusP;
  // 3 live books + a stale workbook line that would skew best/worst if mixed.
  const c = computeConsensus([
    book("DraftKings", 1350.5, "odds_api"),
    book("BetMGM", 1325.5, "odds_api"),
    book("bet365", 1310.5, "odds_api"),
    book("FanDuel", 5000.5, "admin_upload"), // workbook must NOT override live
  ]);
  assert.equal(c.bookCount, 3);
  assert.equal(c.best, 1350.5); // not 5000.5
  assert.ok(c.books.every((b) => b.source === "odds_api"));
});

test("sourceMode uses EFFECTIVE tier sources: live market + lower-tier residue → 'live'", async () => {
  const { computeConsensus, deriveSourceMode } = await consensusP;
  // Mirrors the route: derive sourceMode from the books that SURVIVE tier
  // selection, not the raw rows. A live market carrying discarded seed/admin
  // residue must report 'live', never 'mixed'.
  const marketBooks = [
    book("DraftKings", 1350.5, "odds_api"),
    book("BetMGM", 1325.5, "odds_api"),
    book("FanDuel", 9.5, "admin_upload"), // stale residue, discarded
    book("bet365", 1.5, "seed"), // stale residue, discarded
  ];
  const effective = new Set();
  const consensus = computeConsensus(marketBooks);
  for (const b of consensus.books) effective.add(b.source);
  assert.deepEqual([...effective].sort(), ["odds_api"]);
  assert.equal(deriveSourceMode(effective), "live");
});

test("sourceMode across markets: all-live markets → 'live' despite seed residue", async () => {
  const { computeConsensus, deriveSourceMode } = await consensusP;
  const marketA = [book("DraftKings", 4650.5, "odds_api"), book("bet365", 0.5, "seed")];
  const marketB = [book("BetMGM", 1180.5, "odds_api"), book("FanDuel", 0.5, "seed")];
  const effective = new Set();
  for (const m of [marketA, marketB]) {
    for (const b of computeConsensus(m).books) effective.add(b.source);
  }
  assert.deepEqual([...effective].sort(), ["odds_api"]);
  assert.equal(deriveSourceMode(effective), "live");
});

// ── Refresh scheduling (spec 16 items 14–15) ─────────────────────────────────

test("daily refresh interval is configured to 24 hours", async () => {
  const { REFRESH_INTERVAL_MS } = await configP;
  assert.equal(REFRESH_INTERVAL_MS, 24 * 60 * 60 * 1000);
});

test("manual refresh trigger invokes a refresh once", async () => {
  const { triggerRefresh } = await schedulerP;
  globalThis.__refreshCalls = [];
  await triggerRefresh("manual");
  assert.equal(globalThis.__refreshCalls.length, 1);
});

test("triggerRefresh guards against overlapping runs", async () => {
  const mod = await schedulerP;
  globalThis.__refreshCalls = [];
  globalThis.__blockRefresh = true;
  // Start one refresh that blocks mid-flight, then fire a second concurrently.
  const first = mod.triggerRefresh("manual-a");
  const second = mod.triggerRefresh("manual-b"); // should be skipped (in-flight)
  await second; // returns immediately due to in-flight guard
  assert.equal(globalThis.__refreshCalls.length, 1);
  // Release the first and let it finish.
  globalThis.__releaseRefresh();
  await first;
  globalThis.__blockRefresh = false;
  assert.equal(globalThis.__refreshCalls.length, 1);
});

test("scheduler seeds compiled lines and disables live refresh without ODDS_API_KEY", async () => {
  const { startPlayerPropsScheduler } = await schedulerP;
  const prev = process.env.ODDS_API_KEY;
  delete process.env.ODDS_API_KEY;
  globalThis.__seedCalls = 0;
  globalThis.__refreshCalls = [];
  startPlayerPropsScheduler();
  // seedIfEmpty is always attempted (fire-and-forget); allow the microtask.
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(globalThis.__seedCalls, 1);
  // No live refresh scheduled without the key.
  assert.equal(globalThis.__refreshCalls.length, 0);
  if (prev !== undefined) process.env.ODDS_API_KEY = prev;
});
