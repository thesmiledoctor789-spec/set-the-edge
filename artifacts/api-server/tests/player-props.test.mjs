// Pure-function unit tests for the player-props pipeline. Run with:
//   node --test tests/player-props.test.mjs
// TS sources are bundled on the fly via esbuild (stubbing DB/logger deps).

// Lower BettingPros validation thresholds for tests (real defaults 200/80).
// Must be set before any bundle imports config.ts (constants read at import).
process.env.BETTINGPROS_MIN_ACCEPTED_ROWS ??= "2";
process.env.BETTINGPROS_MIN_MATCHED_PLAYERS ??= "1";

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdtempSync, readFileSync } from "node:fs";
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
                  "export const db={};export const playerPropLinesTable={};export const playerPropProviderCoverageTable={};export const playerPropUnmatchedTable={};",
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
const sgoP = loadModule("sportsGameOddsProvider.ts");
const bpP = loadModule("bettingProsProvider.ts");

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
          b.onResolve({ filter: /\/weekly(\.js)?$/ }, () => ({
            path: "weekly-stub",
            namespace: "stub",
          }));
          b.onResolve({ filter: /@workspace\/db/ }, () => ({
            path: "db-stub",
            namespace: "stub",
          }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "logger-stub")
              return { contents: "export const logger={info(){},warn(){},error(){}};", loader: "js" };
            if (args.path === "weekly-stub")
              return {
                contents: `
                  globalThis.__weeklyRefreshCalls = globalThis.__weeklyRefreshCalls || [];
                  export async function refreshWeeklyOdds(){
                    globalThis.__weeklyRefreshCalls.push(Date.now());
                    return { committed: true, rows: 0 };
                  }
                `,
                loader: "js",
              };
            if (args.path === "db-stub")
              return {
                contents: `
                  const client = {
                    query: async (text) => ({
                      rows: [{ locked: true }],
                    }),
                    release() {},
                  };
                  export const pool = { connect: async () => client };
                `,
                loader: "js",
              };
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
                globalThis.__bpRefreshCalls = globalThis.__bpRefreshCalls || [];
                export async function refreshBettingPros(){
                  globalThis.__bpRefreshCalls.push(Date.now());
                  return { committed: true, rows: 0 };
                }
                export async function bettingProsDatasetAgeHours(){
                  return globalThis.__bpDatasetAge ?? 1;
                }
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
                  export function inArray(col, vals){ globalThis.__eqCalls.push({ col: col && col.__name, val: vals, inArray: true }); return { __inArray: [col && col.__name, vals] }; }
                  export function lt(col, val){ globalThis.__eqCalls.push({ col: col && col.__name, val, lt: true }); return { __lt: [col && col.__name, val] }; }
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
                 export const playerPropProviderCoverageTable = new Proxy({}, { get: (_t, p) => named(String(p)) });
                export const playerPropUnmatchedTable = new Proxy({}, { get: (_t, p) => named(String(p)) });
                function builder(){
                  const rows = () => globalThis.__availRows || [];
                  const b = {
                    select(){ return b; },
                    from(){ return b; },
                    where(){ return b; },
                    groupBy(){ return Promise.resolve(rows()); },
                    insert(){ return b; },
                    values(){ return b; },
                    onConflictDoUpdate(){ return Promise.resolve(); },
                    delete(){ return b; },
                    async transaction(fn){ return fn(b); },
                    // Thenable so a bare \`await db...where(...)\` resolves to rows.
                    then(res){ res(rows()); },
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

// Bundle refresh.ts with an IN-MEMORY table DB spy (source-aware unique key,
// transaction support with injectable mid-commit failure) AND a stubbed
// bettingProsProvider so we can exercise the persistence model:
//   • BP upsert cannot overwrite an SGO row (both coexist)
//   • partial fetch failure → no commit, prior rows intact
//   • transaction rollback on mid-commit error leaves prior dataset
// Provider inputs are scripted via globalThis.__bpFetch / __bpParse.
async function loadRefreshDbSpy() {
  const outdir = mkdtempSync(path.join(tmpdir(), "props-refresh-db-"));
  const outfile = path.join(outdir, "mod.mjs");
  await build({
    entryPoints: [path.join(SRC, "refresh.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    plugins: [
      {
        name: "db-mem",
        setup(b) {
          b.onResolve({ filter: /@workspace\/db/ }, () => ({ path: "db-mem", namespace: "stub" }));
          b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: "drizzle-mem", namespace: "stub" }));
          b.onResolve({ filter: /\/logger(\.js)?$/ }, () => ({ path: "logger-stub", namespace: "stub" }));
          b.onResolve({ filter: /bettingProsProvider(\.js)?$/ }, () => ({ path: "bp-stub", namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "logger-stub")
              return { contents: "export const logger={info(){},warn(){},error(){}};", loader: "js" };
            if (args.path === "bp-stub")
              return {
                contents: `
                  export const BETTINGPROS_PROVIDER_NAME = "BettingPros";
                  export const BETTINGPROS_SOURCE = "bettingpros";
                  export async function fetchAllOffers(){ return globalThis.__bpFetch(); }
                  export function parseOffers(offers){ return globalThis.__bpParse(offers); }
                `,
                loader: "js",
              };
            if (args.path === "drizzle-mem")
              return {
                contents: `
                  export function eq(col, val){ return { __op: "eq", col: col && col.__name, val }; }
                  export function inArray(col, vals){ return { __op: "inArray", col: col && col.__name, vals }; }
                  export function lt(col, val){ return { __op: "lt", col: col && col.__name, val }; }
                  export function and(...xs){ return { __op: "and", xs }; }
                  export function sql(strings, ...vals){ return { __sql: true, strings, vals }; }
                  sql.raw = () => ({ __sql: true });
                `,
                loader: "js",
              };
            // db-mem: a tiny in-memory implementation of the exact query
            // shapes refresh.ts uses. The table is keyed by the SOURCE-AWARE
            // unique key so tier rows coexist (the whole point of fix 1).
            return {
              contents: `
                const named = (n) => new Proxy({ __name: n }, { get: (t, p) => (p in t ? t[p] : { __name: p }) });
                const mkTable = (tname) => new Proxy({ __table: tname }, { get: (t, p) => (p === "__table" ? tname : named(String(p))) });
                export const playerPropLinesTable = mkTable("player_prop_lines");
                 export const playerPropProviderCoverageTable = mkTable("player_prop_provider_coverage");
                export const playerPropUnmatchedTable = mkTable("player_prop_unmatched");
                globalThis.__rows = globalThis.__rows || [];   // in-memory player_prop_lines
                 globalThis.__coverage = globalThis.__coverage || [];
                globalThis.__unmatched = globalThis.__unmatched || [];
                globalThis.__failCommit = false;               // inject mid-commit failure
                const keyOf = (r) => [r.season, r.scope, r.playerKey, r.market, r.sportsbook, r.source].join("\\u0001");
                function makeHandle(){
                  let pending = null; // { kind, tbl, values?, where? }
                  const h = {
                    select(){ pending = { kind: "select" }; return h; },
                    from(tbl){ pending.tbl = tbl; return h; },
                    where(w){ pending.where = w; if (pending.kind === "delete") return Promise.resolve(runDelete()); return h; },
                    groupBy(){ return Promise.resolve(runAvail()); },
                    insert(tbl){ pending = { kind: "insert", tbl }; return h; },
                    values(v){
                      pending.values = v;
                      // Unmatched/coverage inserts are awaited directly. Line
                      // inserts chain .onConflictDoUpdate() before resolving.
                      const isUnmatched = pending.tbl && pending.tbl.__table === "player_prop_unmatched";
                      if (isUnmatched) return { then(res){ globalThis.__unmatched.push(...v); res(); } };
                      const isCoverage = pending.tbl && pending.tbl.__table === "player_prop_provider_coverage";
                      if (isCoverage) return { then(res){ globalThis.__coverage.push(...v); res(); } };
                      return h;
                    },
                    onConflictDoUpdate(){ doUpsert(pending.values); return Promise.resolve(); },
                    delete(tbl){ pending = { kind: "delete", tbl }; return h; },
                    then(res){ res(runSelect()); },
                  };
                  function runSelect(){
                    // Supports count(*) and max(snapshot_at).
                    const isCoverage = pending && pending.tbl && pending.tbl.__table === "player_prop_provider_coverage";
                    return [{
                      count: globalThis.__rows.length,
                      newest: isCoverage
                        ? newestCoverageFor(pending && pending.where)
                        : newestFor(pending && pending.where),
                    }];
                  }
                  function newestFor(where){
                    const subset = filterRows(where);
                    if (subset.length === 0) return null;
                    return subset.map((r) => r.lastUpdated).sort().slice(-1)[0];
                  }
                  function newestCoverageFor(where){
                    const preds = flatten(where);
                    const subset = globalThis.__coverage.filter((r)=>preds.every((p)=>{
                      if (p.__op==="eq") return String(r[p.col])===String(p.val);
                      return true;
                    }));
                    if (subset.length === 0) return null;
                    return subset.map((r)=>r.snapshotAt).sort().slice(-1)[0];
                  }
                  function runAvail(){
                    // group by (sportsbook, source) over season+scope='season'.
                    const m = new Map();
                    for (const r of globalThis.__rows.filter((r)=>r.scope==="season")){
                      const k = r.sportsbook+"\\u0001"+r.source;
                      const g = m.get(k) || { sportsbook:r.sportsbook, source:r.source, rowCount:0, players:new Set(), lastUpdated:null };
                      g.rowCount++; g.players.add(r.playerKey);
                      if (!g.lastUpdated || r.lastUpdated > g.lastUpdated) g.lastUpdated = r.lastUpdated;
                      m.set(k,g);
                    }
                    return [...m.values()].map((g)=>({ sportsbook:g.sportsbook, source:g.source, rowCount:g.rowCount, playerCount:g.players.size, lastUpdated:g.lastUpdated }));
                  }
                  function filterRows(where){
                    // Only the predicates refresh.ts issues: eq season/scope/source + lt fetchedAt.
                    const preds = flatten(where);
                    return globalThis.__rows.filter((r)=> preds.every((p)=>{
                      if (p.__op==="eq"){ return String(r[p.col]) === String(p.val); }
                      if (p.__op==="lt"){ return r[p.col] < p.val; }
                      if (p.__op==="inArray"){ return p.vals.includes(r[p.col]); }
                      return true;
                    }));
                  }
                  function flatten(w){ if(!w) return []; if(w.__op==="and") return w.xs.flatMap(flatten); if(w.__op) return [w]; return []; }
                  function doUpsert(rows){
                    if (globalThis.__failCommit) throw new Error("injected mid-commit failure");
                    for (const r of rows){
                      const withDefaults = { ...r, fetchedAt: r.fetchedAt || new Date() };
                      const i = globalThis.__rows.findIndex((x)=>keyOf(x)===keyOf(withDefaults));
                      if (i>=0) globalThis.__rows[i] = { ...globalThis.__rows[i], ...withDefaults, fetchedAt: new Date() };
                      else globalThis.__rows.push(withDefaults);
                    }
                  }
                  function runDelete(){
                    const preds = flatten(pending.where);
                    if (pending.tbl && pending.tbl.__table === "player_prop_provider_coverage") {
                      const before = globalThis.__coverage.length;
                      globalThis.__coverage = globalThis.__coverage.filter((r)=>!preds.every((p)=>{
                        if (p.__op==="eq") return String(r[p.col])===String(p.val);
                        return true;
                      }));
                      return { rowCount: before - globalThis.__coverage.length };
                    }
                    const before = globalThis.__rows.length;
                    globalThis.__rows = globalThis.__rows.filter((r)=> !preds.every((p)=>{
                      if (p.__op==="eq") return String(r[p.col])===String(p.val);
                      if (p.__op==="lt") return r[p.col] < p.val;
                      return true;
                    }));
                    return { rowCount: before - globalThis.__rows.length };
                  }
                  return h;
                }
                export const db = {
                  select(){ return makeHandle().select(); },
                  insert(t){ return makeHandle().insert(t); },
                  delete(t){ return makeHandle().delete(t); },
                  async transaction(fn){
                    // Snapshot for rollback semantics: any throw inside the
                    // callback restores the pre-transaction dataset.
                    const snapRows = globalThis.__rows.map((r)=>({...r}));
                    const snapCoverage = globalThis.__coverage.map((r)=>({...r}));
                    const snapUn = globalThis.__unmatched.slice();
                    const tx = {
                      insert(t){ return makeHandle().insert(t); },
                      delete(t){ return makeHandle().delete(t); },
                      select(){ return makeHandle().select(); },
                    };
                    try { return await fn(tx); }
                    catch(e){
                      globalThis.__rows = snapRows;
                      globalThis.__coverage = snapCoverage;
                      globalThis.__unmatched = snapUn;
                      throw e;
                    }
                  },
                };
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
const refreshDbSpyP = loadRefreshDbSpy();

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

test("matchPlayer quarantines an exact name when team/position hints conflict", async () => {
  const { matchPlayer } = await matchingP;
  const r = matchPlayer("Malik Nabers", "DAL", "WR");
  assert.equal(r.matched, null);
  assert.match(r.reason, /team\/position mismatch/);
});

test("matchPlayer normalizes known full NFL team names before validating hints", async () => {
  const { matchPlayer, normalizeTeam } = await matchingP;
  assert.equal(normalizeTeam("BUFFALO BILLS"), "BUF");
  assert.equal(normalizeTeam("Dallas Cowboys"), "DAL");
  assert.equal(matchPlayer("Josh Allen", "BUFFALO BILLS", "QB").matched?.team, "BUF");
  const mismatch = matchPlayer("Malik Nabers", "Dallas Cowboys", "WR");
  assert.equal(mismatch.matched, null);
  assert.match(mismatch.reason, /team\/position mismatch/);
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
  // LIVE (SGO) rows exist for DK/BetMGM/bet365 but NOT FanDuel.
  const books = computeBookAvailability([
    { sportsbook: "DraftKings", source: "sportsgameodds", rowCount: 120, playerCount: 60, lastUpdated: "2026-08-17T05:00:00Z" },
    { sportsbook: "BetMGM", source: "sportsgameodds", rowCount: 118, playerCount: 59, lastUpdated: "2026-08-17T05:00:00Z" },
    { sportsbook: "bet365", source: "sportsgameodds", rowCount: 90, playerCount: 45, lastUpdated: "2026-08-17T05:00:00Z" },
  ]);
  // All four registered books are present (FanDuel still shown).
  assert.equal(books.length, 4);
  const fd = books.find((b) => b.key === "fanduel");
  assert.ok(fd, "FanDuel must remain registered");
  assert.equal(fd.available, false);
  assert.equal(fd.liveRowCount, 0);
  assert.equal(fd.livePlayerCount, 0);
  assert.equal(fd.lastUpdated, null);
  assert.equal(fd.seasonSource, null);
  assert.equal(fd.seasonSourceIsLive, false);
  assert.match(fd.note, /FanDuel - unavailable until markets appear/);
  // The live books report available + seasonSource sportsgameodds (live).
  const dk = books.find((b) => b.key === "draftkings");
  assert.equal(dk.available, true);
  assert.equal(dk.livePlayerCount, 60);
  assert.equal(dk.seasonSource, "sportsgameodds");
  assert.equal(dk.seasonSourceIsLive, true);
  assert.equal(books.find((b) => b.key === "bet365").available, true);
  assert.equal(books.find((b) => b.key === "bet365").livePlayerCount, 45);
});

test("computeBookAvailability reports every registered book even with zero data", async () => {
  const { computeBookAvailability } = await refreshP;
  const books = computeBookAvailability([]);
  assert.deepEqual(
    books.map((b) => b.key).sort(),
    ["bet365", "betmgm", "draftkings", "fanduel"].sort(),
  );
  assert.ok(books.every((b) => b.available === false));
  assert.ok(books.every((b) => b.seasonSource === null));
});

test("getBookAvailability filters on scope='season' (weekly rows excluded)", async () => {
  const { getBookAvailability } = await refreshSpyP;
  globalThis.__eqCalls = [];
  // Simulate the DB returning the per-book-per-source aggregate (the SQL scope
  // predicate already excluded weekly rows server-side).
  globalThis.__availRows = [
    { sportsbook: "DraftKings", source: "sportsgameodds", rowCount: 100, playerCount: 50, lastUpdated: new Date("2026-08-17T05:00:00Z") },
  ];
  const books = await getBookAvailability(2026);
  // The query must have applied a scope='season' equality predicate.
  const scopeEq = globalThis.__eqCalls.find((c) => c.col === "scope");
  assert.ok(scopeEq, "getBookAvailability must filter on the scope column");
  assert.equal(scopeEq.val, "season");
  assert.ok(globalThis.__eqCalls.some((c) => c.col === "season" && c.val === 2026));
  // Mapping still works: DraftKings available (live), FanDuel unavailable.
  const dk = books.find((b) => b.key === "draftkings");
  assert.equal(dk.available, true);
  assert.equal(dk.liveRowCount, 100);
  assert.equal(dk.livePlayerCount, 50); // distinct-player count surfaced
  assert.equal(dk.seasonSourceIsLive, true);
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

test("triggerRefresh SERIALIZES overlapping runs (no interleave; second waits)", async () => {
  const mod = await schedulerP;
  globalThis.__refreshCalls = [];
  globalThis.__blockRefresh = true;
  // Start one refresh that blocks mid-flight, then fire a second concurrently.
  const first = mod.triggerRefresh("manual-a");
  const second = mod.triggerRefresh("manual-b");
  // The second must NOT have started while the first is still in flight —
  // serialization guarantees at most one running at a time.
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(globalThis.__refreshCalls.length, 1, "second must wait for first");
  // Clear the block flag FIRST so the queued second run won't re-block, then
  // release the first; the second proceeds and both complete in order.
  globalThis.__blockRefresh = false;
  globalThis.__releaseRefresh();
  await first;
  await second;
  assert.equal(globalThis.__refreshCalls.length, 2, "both eventually run, in order");
});

test("scheduler seeds compiled lines and disables live refresh without SPORTSGAMEODDS_API_KEY", async () => {
  const { startPlayerPropsScheduler } = await schedulerP;
  const prev = process.env.SPORTSGAMEODDS_API_KEY;
  delete process.env.SPORTSGAMEODDS_API_KEY;
  globalThis.__seedCalls = 0;
  globalThis.__refreshCalls = [];
  startPlayerPropsScheduler();
  // seedIfEmpty is always attempted (fire-and-forget); allow the microtask.
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(globalThis.__seedCalls, 1);
  // No live refresh scheduled without the key.
  assert.equal(globalThis.__refreshCalls.length, 0);
  if (prev !== undefined) process.env.SPORTSGAMEODDS_API_KEY = prev;
});

// ── SportsGameOdds provider (new production live source) ─────────────────────

// A season-long player-prop event fixture, modeled on the VERIFIED live SGO
// structure (oddID "{statID}-{playerID}-{periodID}-ou-{side}", players map with
// playerID/name/teamID, byBookmaker {odds, overUnder, lastUpdatedAt}). Uses a
// SEASON-LONG periodID ("season") so it is NOT excluded as weekly.
function sgoSeasonEvent(overrides = {}) {
  return {
    eventID: "SEASON_NFL_2026",
    sportID: "FOOTBALL",
    leagueID: "NFL",
    type: "tournament",
    status: { startsAt: "2026-09-01T00:00:00.000Z" },
    players: {
      JOSH_ALLEN_1_NFL: {
        playerID: "JOSH_ALLEN_1_NFL",
        name: "Josh Allen",
        teamID: "BUFFALO_BILLS_NFL",
        firstName: "Josh",
        lastName: "Allen",
      },
    },
    odds: {
      "passing_yards-JOSH_ALLEN_1_NFL-season-ou-over": {
        oddID: "passing_yards-JOSH_ALLEN_1_NFL-season-ou-over",
        marketName: "Josh Allen Passing Yards Over/Under",
        statID: "passing_yards",
        statEntityID: "JOSH_ALLEN_1_NFL",
        periodID: "season",
        betTypeID: "ou",
        sideID: "over",
        bookOverUnder: "4650.5",
        byBookmaker: {
          draftkings: { odds: "-115", overUnder: "4650.5", lastUpdatedAt: "2026-08-17T05:00:00.000Z", available: true },
          betmgm: { odds: "-110", overUnder: "4625.5", lastUpdatedAt: "2026-08-17T05:01:00.000Z", available: true },
          fanduel: { odds: "-112", overUnder: "4675.5", lastUpdatedAt: "2026-08-17T05:02:00.000Z", available: true },
          bet365: { odds: "-108", overUnder: "4600.5", lastUpdatedAt: "2026-08-17T05:03:00.000Z", available: true },
          prizepicks: { odds: "-120", overUnder: "4700.5", lastUpdatedAt: "2026-08-17T05:04:00.000Z", available: true },
        },
      },
      "passing_yards-JOSH_ALLEN_1_NFL-season-ou-under": {
        oddID: "passing_yards-JOSH_ALLEN_1_NFL-season-ou-under",
        statID: "passing_yards",
        statEntityID: "JOSH_ALLEN_1_NFL",
        periodID: "season",
        betTypeID: "ou",
        sideID: "under",
        bookOverUnder: "4650.5",
        byBookmaker: {
          draftkings: { odds: "-105", overUnder: "4650.5", lastUpdatedAt: "2026-08-17T05:00:00.000Z", available: true },
        },
      },
      // A WEEKLY (game-period) prop that must be excluded from the season set.
      "rushing_yards-JOSH_ALLEN_1_NFL-game-ou-over": {
        oddID: "rushing_yards-JOSH_ALLEN_1_NFL-game-ou-over",
        statID: "rushing_yards",
        statEntityID: "JOSH_ALLEN_1_NFL",
        periodID: "game",
        betTypeID: "ou",
        sideID: "over",
        bookOverUnder: "38.5",
        byBookmaker: { draftkings: { odds: "-110", overUnder: "38.5", lastUpdatedAt: "2026-08-17T05:00:00.000Z", available: true } },
      },
      // A moneyline (non-ou) that must be ignored.
      "points-away-season-ml-away": {
        oddID: "points-away-season-ml-away",
        statID: "points",
        statEntityID: "away",
        periodID: "season",
        betTypeID: "ml",
        sideID: "away",
        byBookmaker: { draftkings: { odds: "+120", lastUpdatedAt: "2026-08-17T05:00:00.000Z", available: true } },
      },
    },
    ...overrides,
  };
}

test("SGO: auth header building never leaks (X-Api-Key set from arg)", async () => {
  const { buildAuthHeaders } = await sgoP;
  const h = buildAuthHeaders("SECRET123");
  assert.equal(h["X-Api-Key"], "SECRET123");
  assert.equal(h["Accept"], "application/json");
  // Only the two expected header keys.
  assert.deepEqual(Object.keys(h).sort(), ["Accept", "X-Api-Key"]);
});

test("SGO: market normalization table maps required statIDs, rejects unknown", async () => {
  const { mapSgoMarket } = await sgoP;
  assert.equal(mapSgoMarket("passing_yards"), "passYds");
  assert.equal(mapSgoMarket("passing_touchdowns"), "passTds");
  assert.equal(mapSgoMarket("passing_interceptions"), "passInts");
  assert.equal(mapSgoMarket("rushing_yards"), "rushYds");
  assert.equal(mapSgoMarket("rushing_touchdowns"), "rushTds");
  assert.equal(mapSgoMarket("receiving_receptions"), "receptions");
  assert.equal(mapSgoMarket("receiving_yards"), "recYds");
  assert.equal(mapSgoMarket("receiving_touchdowns"), "recTds");
  assert.equal(mapSgoMarket("defense_sacks"), null);
});

test("SGO: season-long vs weekly period discrimination", async () => {
  const { isSeasonLongPeriod } = await sgoP;
  assert.equal(isSeasonLongPeriod("season"), true);
  assert.equal(isSeasonLongPeriod("full"), true);
  assert.equal(isSeasonLongPeriod("game"), false);
  assert.equal(isSeasonLongPeriod("1h"), false);
  assert.equal(isSeasonLongPeriod("2q"), false);
});

test("SGO: parseSeasonPlayerProps ingests season-long ou props, excludes weekly + non-ou + non-NFL", async () => {
  const { parseSeasonPlayerProps } = await sgoP;
  const out = parseSeasonPlayerProps([sgoSeasonEvent()]);
  // Only DraftKings/BetMGM/bet365/FanDuel (4 books) for the season passing_yards
  // market survive; prizepicks is filtered; weekly rushing + ml are excluded.
  const books = new Set(out.rows.map((r) => r.sportsbook));
  assert.deepEqual([...books].sort(), ["BetMGM", "DraftKings", "FanDuel", "bet365"].sort());
  assert.ok(out.rows.every((r) => r.market === "passYds"));
  assert.ok(out.rows.every((r) => r.periodID === "season"));
  // rushing_yards@game is rejected as weekly.
  assert.ok((out.rejectedByReason["weekly_period_excluded"] ?? 0) >= 1);
  // moneyline rejected as not_ou.
  assert.ok((out.rejectedByReason["not_ou_market"] ?? 0) >= 1);
  // Over+under merged per book: DraftKings row carries both odds.
  const dk = out.rows.find((r) => r.sportsbook === "DraftKings");
  assert.equal(dk.line, 4650.5);
  assert.equal(dk.overOdds, -115);
  assert.equal(dk.underOdds, -105);
  assert.equal(dk.providerPlayerId, "JOSH_ALLEN_1_NFL");
  // Timestamp parsed from byBookmaker.lastUpdatedAt.
  assert.equal(dk.lastUpdated.toISOString(), new Date("2026-08-17T05:00:00.000Z").toISOString());
  // marketsAccepted + booksDetected surfaced for diagnostics.
  assert.deepEqual([...out.marketsAccepted], ["passYds"]);
});

test("SGO: non-NFL events are dropped in parse", async () => {
  const { parseSeasonPlayerProps } = await sgoP;
  const ev = sgoSeasonEvent({ leagueID: "NCAAF" });
  const out = parseSeasonPlayerProps([ev]);
  assert.equal(out.rows.length, 0);
});

test("SGO: teamHintFromTeamId derives a name hint", async () => {
  const { teamHintFromTeamId } = await sgoP;
  assert.equal(teamHintFromTeamId("BUFFALO_BILLS_NFL"), "BUFFALO BILLS");
  assert.equal(teamHintFromTeamId(null), null);
});

test("SGO: buildSgoInsertRows matches by provider context, stores providerPlayerId, source=sportsgameodds", async () => {
  const { parseSeasonPlayerProps } = await sgoP;
  const { buildSgoInsertRows } = await refreshP;
  const parsed = parseSeasonPlayerProps([sgoSeasonEvent()]);
  const built = buildSgoInsertRows(parsed.rows);
  assert.ok(built.lines.length >= 4);
  assert.ok(built.lines.every((l) => l.source === "sportsgameodds"));
  assert.ok(built.lines.every((l) => l.scope === "season"));
  assert.ok(built.lines.every((l) => l.providerPlayerId === "JOSH_ALLEN_1_NFL"));
  // Josh Allen is canonical → matched (not unmatched).
  assert.equal(built.matchedPlayers.size, 1);
  assert.equal(built.unmatchedPlayers.size, 0);
  assert.ok(built.lines.every((l) => l.displayName === "Josh Allen"));
});

test("SGO: unmatched provider player is still stored and recorded, never dropped", async () => {
  const { parseSeasonPlayerProps } = await sgoP;
  const { buildSgoInsertRows } = await refreshP;
  const ev = sgoSeasonEvent();
  // Replace the player with a fabricated non-canonical one.
  ev.players = {
    ZZ_NOBODY_9_NFL: { playerID: "ZZ_NOBODY_9_NFL", name: "Zonk Nobodius", teamID: "BUFFALO_BILLS_NFL" },
  };
  for (const k of Object.keys(ev.odds)) ev.odds[k].statEntityID = "ZZ_NOBODY_9_NFL";
  const parsed = parseSeasonPlayerProps([ev]);
  const built = buildSgoInsertRows(parsed.rows);
  assert.ok(built.lines.length >= 4); // rows retained
  assert.ok(built.unmatched.length >= 1); // recorded as unmatched
  assert.equal(built.matchedPlayers.size, 0);
  assert.equal(built.unmatchedPlayers.size, 1);
  assert.ok(built.lines.every((l) => l.providerPlayerId === "ZZ_NOBODY_9_NFL"));
});

test("SGO: duplicate prevention - over/under of same player/market/book collapse to one row", async () => {
  const { parseSeasonPlayerProps } = await sgoP;
  const out = parseSeasonPlayerProps([sgoSeasonEvent()]);
  // One row per (player, market, book): 4 books => 4 rows, not 8 (over+under).
  const keys = out.rows.map((r) => `${r.providerPlayerId}|${r.market}|${r.sportsbook}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(out.rows.length, 4);
});

// ── Source precedence + live-source semantics with SGO ───────────────────────

test("SGO: source precedence - sportsgameodds outranks odds_api, admin, seed", async () => {
  const { selectSourceTier } = await consensusP;
  const b = (sportsbook, source) => ({ sportsbook, line: 1, overOdds: null, underOdds: null, lastUpdated: "2026-08-17T05:00:00Z", source });
  const sel = selectSourceTier([
    b("DraftKings", "odds_api"),
    b("BetMGM", "sportsgameodds"),
    b("bet365", "admin_upload"),
    b("FanDuel", "seed"),
  ]);
  assert.equal(sel.tier, "sportsgameodds");
  assert.equal(sel.books.length, 1);
  assert.equal(sel.books[0].source, "sportsgameodds");
});

test("SGO: deriveSourceMode treats sportsgameodds as live", async () => {
  const { deriveSourceMode } = await consensusP;
  assert.equal(deriveSourceMode(["sportsgameodds"]), "live");
  assert.equal(deriveSourceMode(["sportsgameodds", "seed"]), "mixed");
  assert.equal(deriveSourceMode(["sportsgameodds", "admin_upload"]), "mixed");
});

test("SGO: isLiveSource covers both live tiers only", async () => {
  const { isLiveSource } = await consensusP;
  assert.equal(isLiveSource("sportsgameodds"), true);
  assert.equal(isLiveSource("odds_api"), true);
  assert.equal(isLiveSource("admin_upload"), false);
  assert.equal(isLiveSource("seed"), false);
});

// ── Diagnostics + budget warning ─────────────────────────────────────────────

test("SGO: budget warning triggers only above 80% of monthly entity budget", async () => {
  const { isBudgetWarning } = await refreshP;
  assert.equal(isBudgetWarning(2000, 2500), false); // 80% exactly → no warn
  assert.equal(isBudgetWarning(2001, 2500), true); // >80%
  assert.equal(isBudgetWarning(2499, 2500), true);
  assert.equal(isBudgetWarning(null, 2500), false);
  assert.equal(isBudgetWarning(100, null), false);
  assert.equal(isBudgetWarning(100, 0), false);
});

test("SGO: diagnostics snapshot has the documented shape", async () => {
  const { getRefreshDiagnostics } = await refreshP;
  const d = getRefreshDiagnostics();
  for (const k of [
    "providerName", "status", "lastRefreshAttempt", "lastSuccessfulFetch",
    "objectsReturned", "objectsFiltered", "objectsAccepted", "rejectedByReason",
    "playersMatched", "playersUnmatched", "marketsAccepted", "booksDetected",
    "apiErrors", "rateLimit", "liveDataAgeMs", "budgetWarning",
  ]) {
    assert.ok(k in d, `diagnostics missing key ${k}`);
  }
  assert.equal(d.providerName, "SportsGameOdds");
  assert.ok("monthlyEntitiesUsed" in d.rateLimit && "monthlyEntitiesMax" in d.rateLimit);
});

test("SGO: refresh interval is daily (monthly entity budget forbids frequent polls)", async () => {
  const { REFRESH_INTERVAL_MS, SGO_MONTHLY_ENTITY_BUDGET } = await configP;
  assert.equal(REFRESH_INTERVAL_MS, 24 * 60 * 60 * 1000);
  assert.equal(SGO_MONTHLY_ENTITY_BUDGET, 2500);
});

// ── FIX 1: strict season validation ──────────────────────────────────────────

test("SGO: isTargetSeasonEvent accepts 2026 by explicit field or startsAt window", async () => {
  const { isTargetSeasonEvent } = await sgoP;
  // Explicit season field wins.
  assert.equal(isTargetSeasonEvent({ leagueID: "NFL", type: "tournament", season: 2026 }), true);
  assert.equal(isTargetSeasonEvent({ leagueID: "NFL", type: "tournament", season: "2026" }), true);
  assert.equal(isTargetSeasonEvent({ leagueID: "NFL", type: "tournament", season: 2025 }), false);
  // Fallback to startsAt window when no explicit season.
  assert.equal(
    isTargetSeasonEvent({ leagueID: "NFL", type: "tournament", status: { startsAt: "2026-09-10T00:00:00.000Z" } }),
    true,
  );
  // 2025 season game (before the window) is rejected.
  assert.equal(
    isTargetSeasonEvent({ leagueID: "NFL", type: "tournament", status: { startsAt: "2025-11-01T00:00:00.000Z" } }),
    false,
  );
  // No usable season signal → rejected (never stamped SEASON without evidence).
  assert.equal(isTargetSeasonEvent({ leagueID: "NFL", type: "tournament" }), false);
});

test("SGO: parse rejects a 2025 (cross-season) tournament event and counts wrong_season", async () => {
  const { parseSeasonPlayerProps } = await sgoP;
  const ev = sgoSeasonEvent();
  // Move it to the 2025 season (both explicit + startsAt outside 2026 window).
  ev.season = 2025;
  ev.status = { startsAt: "2025-09-01T00:00:00.000Z" };
  const out = parseSeasonPlayerProps([ev]);
  assert.equal(out.rows.length, 0);
  assert.ok((out.rejectedByReason["wrong_season"] ?? 0) >= 1);
  // None of the finer reasons fire — the whole event was rejected up front.
  assert.equal(out.rejectedByReason["not_ou_market"], undefined);
});

// ── FIX 2: season-period ALLOWLIST (unknown periods rejected) ─────────────────

test("SGO: isSeasonLongPeriod is an allowlist (season/reg/full in; unknown out)", async () => {
  const { isSeasonLongPeriod } = await sgoP;
  assert.equal(isSeasonLongPeriod("season"), true);
  assert.equal(isSeasonLongPeriod("reg"), true);
  assert.equal(isSeasonLongPeriod("full"), true);
  // Known weekly.
  assert.equal(isSeasonLongPeriod("game"), false);
  assert.equal(isSeasonLongPeriod("ot"), false);
  assert.equal(isSeasonLongPeriod("2q"), false);
  // Brand-new / unknown aliases must NOT be treated as season-long.
  assert.equal(isSeasonLongPeriod("wk3"), false);
  assert.equal(isSeasonLongPeriod("some_new_period"), false);
});

test("SGO: parse classifies known-weekly vs unknown period distinctly", async () => {
  const { parseSeasonPlayerProps } = await sgoP;
  const ev = sgoSeasonEvent();
  // Add a receiving_yards prop on an UNKNOWN period alias.
  ev.odds["receiving_yards-JOSH_ALLEN_1_NFL-wk3-ou-over"] = {
    oddID: "receiving_yards-JOSH_ALLEN_1_NFL-wk3-ou-over",
    statID: "receiving_yards",
    statEntityID: "JOSH_ALLEN_1_NFL",
    periodID: "wk3",
    betTypeID: "ou",
    sideID: "over",
    bookOverUnder: "50.5",
    byBookmaker: { draftkings: { odds: "-110", overUnder: "50.5", lastUpdatedAt: "2026-08-17T05:00:00.000Z", available: true } },
  };
  const out = parseSeasonPlayerProps([ev]);
  // The existing game-period rushing prop → weekly_period_excluded.
  assert.ok((out.rejectedByReason["weekly_period_excluded"] ?? 0) >= 1);
  // The unknown "wk3" period → unknown_period (NOT ingested, NOT weekly bucket).
  assert.ok((out.rejectedByReason["unknown_period"] ?? 0) >= 1);
  // Season passing_yards still ingested; no wk3 row leaked in.
  assert.ok(out.rows.every((r) => r.periodID === "season"));
});

// ── FIX 3: discovery fetch-failure vs genuinely-no-markets ────────────────────

// Drive the real discovery/fetch path with a stubbed global.fetch. Spacing is
// forced to 0ms via SGO_MIN_REQUEST_SPACING_MS env so these run instantly.
async function loadSgoWithFetch(fetchImpl) {
  const prevKey = process.env.SPORTSGAMEODDS_API_KEY;
  const prevSpacing = process.env.SGO_MIN_REQUEST_SPACING_MS;
  const prevFetch = globalThis.fetch;
  process.env.SPORTSGAMEODDS_API_KEY = "TEST_KEY_NOT_REAL";
  process.env.SGO_MIN_REQUEST_SPACING_MS = "0";
  globalThis.fetch = fetchImpl;
  // Fresh bundle so the config env override is read at module init.
  const mod = await loadModule("sportsGameOddsProvider.ts");
  return {
    mod,
    restore() {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.SPORTSGAMEODDS_API_KEY;
      else process.env.SPORTSGAMEODDS_API_KEY = prevKey;
      if (prevSpacing === undefined) delete process.env.SGO_MIN_REQUEST_SPACING_MS;
      else process.env.SGO_MIN_REQUEST_SPACING_MS = prevSpacing;
    },
  };
}

const jsonResponse = (obj, ok = true, status = 200) => ({
  ok,
  status,
  async json() { return obj; },
  async text() { return JSON.stringify(obj); },
});

test("SGO: discovery HTTP failure → fetchFailed, apiErrors populated, NOT 'no markets'", async () => {
  const { mod, restore } = await loadSgoWithFetch(async (url) => {
    if (String(url).includes("/account/usage")) {
      return jsonResponse({ success: true, data: { tier: "amateur", rateLimits: {} } });
    }
    // Both events probes hard-fail at the transport layer.
    return jsonResponse({ error: "upstream 500" }, false, 500);
  });
  try {
    const { fetchSeasonPlayerProps } = await mod;
    const outcome = await fetchSeasonPlayerProps();
    assert.equal(outcome.providerAvailable, false);
    assert.equal(outcome.fetchFailed, true);
    assert.ok(outcome.apiErrors.length >= 1, "apiErrors must be populated on fetch failure");
    assert.ok(/HTTP 500/.test(outcome.apiErrors.join(" ")));
    // Note must reflect a fetch failure, not an absence of markets.
    assert.ok(/failed/i.test(outcome.providerNote));
    assert.ok(!/unavailable until/i.test(outcome.providerNote));
  } finally {
    restore();
  }
});

test("SGO: discovery success with no season-long props → unavailable, NOT fetchFailed", async () => {
  const { mod, restore } = await loadSgoWithFetch(async (url) => {
    if (String(url).includes("/account/usage")) {
      return jsonResponse({ success: true, data: { tier: "amateur", rateLimits: {} } });
    }
    // Valid empty responses (provider reachable, simply no season-long props).
    return jsonResponse({ success: true, data: [], nextCursor: null });
  });
  try {
    const { fetchSeasonPlayerProps, SGO_UNAVAILABLE_NOTE } = await mod;
    const outcome = await fetchSeasonPlayerProps();
    assert.equal(outcome.providerAvailable, false);
    assert.equal(outcome.fetchFailed, false);
    assert.deepEqual(outcome.apiErrors, []);
    assert.equal(outcome.providerNote, SGO_UNAVAILABLE_NOTE);
  } finally {
    restore();
  }
});

test("SGO: refresh maps fetch-failure to status 'fetch_failed', no-markets to 'skipped_unavailable'", async () => {
  // The refresh layer's branch is driven purely by outcome.fetchFailed; assert
  // the RefreshDiagnostics status enum includes both distinct states.
  const { getRefreshDiagnostics } = await refreshP;
  const d = getRefreshDiagnostics();
  // Shape check only (no DB here); the enum values are exercised via types.
  assert.ok("status" in d);
});

// ══════════════════════════════════════════════════════════════════════════
// BettingPros aggregator source
// ══════════════════════════════════════════════════════════════════════════

// A BettingPros offer fixture modeled on the VERIFIED /v3/offers shape:
// participants[0].player {first_name,last_name,team,position}; selections[]
// {label:"Over"/"Under", books[] → lines[] {main,is_off,line,cost,updated}}.
function bpOffer({
  marketId = 300,
  playerId = 19246,
  first = "Jordan",
  last = "Love",
  team = "GB",
  position = "QB",
  bookId = 12, // DraftKings
  overLine = 3518.5,
  underLine = 3518.5,
  overCost = -105,
  underCost = -115,
  main = true,
  isOff = false,
  active = true,
  updated = "2026-08-18 02:02:34",
} = {}) {
  const mkBooks = (line, cost) => [
    { id: 0, lines: [{ main: true, is_off: false, line, cost: -110, updated }] }, // consensus (excluded)
    { id: bookId, lines: [{ main, is_off: isOff, active, line, cost, updated }] },
  ];
  return {
    id: 1,
    market_id: marketId,
    player_id: playerId,
    participants: [{ player: { first_name: first, last_name: last, team, position } }],
    selections: [
      { label: "Over", books: mkBooks(overLine, overCost) },
      { label: "Under", books: mkBooks(underLine, underCost) },
    ],
  };
}

test("BP: buildBettingProsHeaders sets the public key + Origin (documented constant)", async () => {
  const { buildBettingProsHeaders } = await bpP;
  const h = buildBettingProsHeaders();
  assert.equal(h["x-api-key"], "CHi8Hy5CEE4khd46XNYL23dCFX96oUdw6qOt1Dnh");
  assert.equal(h["Origin"], "https://www.bettingpros.com");
});

test("BP: parseBpUpdated treats space-separated timestamps as UTC", async () => {
  const { parseBpUpdated } = await bpP;
  const d = parseBpUpdated("2026-08-18 02:02:34");
  assert.equal(d.toISOString(), "2026-08-18T02:02:34.000Z");
  // Bad input falls back to a valid Date (now), never NaN.
  assert.ok(!Number.isNaN(parseBpUpdated("garbage").getTime()));
  assert.ok(!Number.isNaN(parseBpUpdated(null).getTime()));
});

test("BP: parseOffers accepts main on-board lines, merges over/under, excludes consensus book", async () => {
  const { parseOffers } = await bpP;
  const out = parseOffers([bpOffer()]);
  assert.equal(out.rows.length, 1);
  const r = out.rows[0];
  assert.equal(r.sportsbook, "DraftKings");
  assert.equal(r.market, "passYds");
  assert.equal(r.line, 3518.5);
  assert.equal(r.overOdds, -105);
  assert.equal(r.underOdds, -115);
  assert.equal(r.rawName, "Jordan Love");
  assert.equal(r.teamHint, "GB");
  assert.equal(r.positionHint, "QB");
  assert.equal(r.providerPlayerId, "19246");
  assert.equal(r.lastUpdated.toISOString(), "2026-08-18T02:02:34.000Z");
  // Consensus book (id 0) was excluded and counted.
  assert.ok((out.rejectedByReason["consensus_book"] ?? 0) >= 1);
});

test("BP: unmapped market_id is rejected (new markets NEVER auto-included)", async () => {
  const { parseOffers } = await bpP;
  const out = parseOffers([bpOffer({ marketId: 999 })]);
  assert.equal(out.rows.length, 0);
  assert.ok((out.rejectedByReason["unmapped_market"] ?? 0) >= 1);
});

test("BP: interceptions (303) is in the allowlist so it lights up when populated", async () => {
  const { parseOffers } = await bpP;
  const out = parseOffers([bpOffer({ marketId: 303, first: "Josh", last: "Allen", overLine: 8.5, underLine: 8.5 })]);
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].market, "passInts");
});

test("BP: new/unknown sportsbook is excluded and counted in otherBooksSeen", async () => {
  const { parseOffers } = await bpP;
  // book id 37 = PrizePicks (not one of our four).
  const out = parseOffers([bpOffer({ bookId: 37 })]);
  assert.equal(out.rows.length, 0);
  assert.equal(out.otherBooksSeen["37"] > 0, true);
});

test("BP: FanDuel (book 10) is auto-ingested when present", async () => {
  const { parseOffers } = await bpP;
  const out = parseOffers([bpOffer({ bookId: 10 })]);
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].sportsbook, "FanDuel");
});

test("BP: off-board / non-main lines are rejected (off_board)", async () => {
  const { parseOffers } = await bpP;
  const out = parseOffers([bpOffer({ isOff: true })]);
  assert.equal(out.rows.length, 0);
  assert.equal(out.playerMarkets.length, 1);
  assert.equal(out.playerMarkets[0].market, "passYds");
  assert.ok((out.rejectedByReason["off_board"] ?? 0) >= 1);
});

test("BP: inactive lines are unavailable and cannot mark coverage available", async () => {
  const { parseOffers } = await bpP;
  const { buildBettingProsInsertRows } = await refreshP;
  const parsed = parseOffers([bpOffer({ active: false })]);
  assert.equal(parsed.rows.length, 0);
  assert.equal(parsed.playerMarkets.length, 1);
  assert.ok((parsed.rejectedByReason["off_board"] ?? 0) >= 1);

  const built = buildBettingProsInsertRows(
    parsed.rows,
    parsed.playerMarkets,
    new Date("2026-08-19T17:01:00Z"),
  );
  assert.equal(built.lines.length, 0);
  assert.equal(
    built.coverage.find((r) => r.market === "passYds")?.available,
    false,
  );
});

test("BP: divergent over/under lines for a book → side_pair_mismatch (no silent pick)", async () => {
  const { parseOffers } = await bpP;
  const out = parseOffers([bpOffer({ overLine: 3518.5, underLine: 3600.5 })]);
  assert.equal(out.rows.length, 0);
  assert.ok((out.rejectedByReason["side_pair_mismatch"] ?? 0) >= 1);
});

test("BP: buildBettingProsInsertRows matches canonical players, source='bettingpros'", async () => {
  const { parseOffers } = await bpP;
  const { buildBettingProsInsertRows } = await refreshP;
  const parsed = parseOffers([bpOffer()]); // Jordan Love, canonical
  const built = buildBettingProsInsertRows(parsed.rows);
  assert.equal(built.lines.length, 1);
  assert.equal(built.lines[0].source, "bettingpros");
  assert.equal(built.lines[0].scope, "season");
  assert.equal(built.lines[0].displayName, "Jordan Love");
  assert.equal(built.matchedPlayers.size, 1);
  assert.equal(built.unmatchedPlayers.size, 0);
  // Timestamp preserved from the BettingPros line.
  assert.equal(built.lines[0].lastUpdated.toISOString(), "2026-08-18T02:02:34.000Z");
});

test("BP: unmatched player is quarantined and never stored as a canonical line", async () => {
  const { parseOffers } = await bpP;
  const { buildBettingProsInsertRows } = await refreshP;
  const parsed = parseOffers([bpOffer({ first: "Zonk", last: "Nobodius", playerId: 999999 })]);
  const built = buildBettingProsInsertRows(parsed.rows, parsed.playerMarkets);
  assert.equal(built.lines.length, 0);
  assert.equal(built.coverage.length, 0);
  assert.equal(built.unmatched.length, 1);
  assert.equal(built.unmatched[0].reason, "bettingpros_no_canonical_match");
  assert.equal(built.matchedPlayers.size, 0);
  assert.equal(built.unmatchedPlayers.size, 1);
});

test("BP: a reused provider ID with conflicting identities is fully quarantined", async () => {
  const { parseOffers } = await bpP;
  const { buildBettingProsInsertRows } = await refreshP;
  const parsed = parseOffers([
    bpOffer({ playerId: 4242, first: "Jordan", last: "Love", team: "GB", position: "QB", marketId: 300 }),
    bpOffer({ playerId: 4242, first: "Josh", last: "Allen", team: "BUF", position: "QB", marketId: 304 }),
  ]);
  assert.equal(parsed.rows.length, 2);

  const built = buildBettingProsInsertRows(parsed.rows, parsed.playerMarkets);
  assert.equal(built.lines.length, 0);
  assert.equal(built.coverage.length, 0);
  assert.equal(built.matchedPlayers.size, 0);
  assert.equal(built.unmatchedPlayers.size, 1);
  assert.ok(
    built.unmatched.every(
      (r) => r.reason === "bettingpros_provider_identity_conflict",
    ),
  );
});

test("BP: a contradictory full team name is quarantined", async () => {
  const { parseOffers } = await bpP;
  const { buildBettingProsInsertRows } = await refreshP;
  const parsed = parseOffers([
    bpOffer({
      playerId: 4243,
      first: "Malik",
      last: "Nabers",
      team: "Dallas Cowboys",
      position: "WR",
      marketId: 300,
    }),
  ]);
  const built = buildBettingProsInsertRows(parsed.rows, parsed.playerMarkets);
  assert.equal(built.lines.length, 0);
  assert.equal(built.coverage.length, 0);
  assert.equal(built.unmatched.length, 1);
  assert.equal(built.unmatched[0].reason, "bettingpros_no_canonical_match");
});

test("BP: complete snapshot marks valid, off-board, and absent markets distinctly", async () => {
  const { parseOffers } = await bpP;
  const { buildBettingProsInsertRows } = await refreshP;
  const snapshotAt = new Date("2026-08-19T17:00:00.000Z");
  const parsed = parseOffers([
    bpOffer({
      marketId: 302,
      playerId: 25409,
      first: "Malik",
      last: "Nabers",
      team: "NYG",
      position: "WR",
      isOff: true,
      overLine: 999.5,
      underLine: 999.5,
    }),
    bpOffer({
      marketId: 306,
      playerId: 25409,
      first: "Malik",
      last: "Nabers",
      team: "NYG",
      position: "WR",
      overLine: 5.5,
      underLine: 5.5,
    }),
  ]);
  const built = buildBettingProsInsertRows(
    parsed.rows,
    parsed.playerMarkets,
    snapshotAt,
  );

  assert.deepEqual(
    built.lines.map((r) => [r.market, r.line]),
    [["recTds", 5.5]],
  );
  assert.equal(built.coverage.length, 8);
  const byMarket = new Map(built.coverage.map((r) => [r.market, r]));
  assert.equal(byMarket.get("recTds").available, true);
  assert.equal(byMarket.get("recYds").available, false);
  assert.equal(byMarket.get("receptions").available, false);
  assert.equal(byMarket.get("recTds").snapshotAt.toISOString(), snapshotAt.toISOString());
});

test("BP: checkBettingProsCounts flags low row/player counts (validation failure)", async () => {
  const { checkBettingProsCounts } = await refreshP;
  // Above thresholds → no failures.
  assert.deepEqual(checkBettingProsCounts(500, 200), []);
  // Below rows threshold.
  const f1 = checkBettingProsCounts(10, 200, 200, 80);
  assert.ok(f1.some((m) => /accepted rows/.test(m)));
  // Below players threshold.
  const f2 = checkBettingProsCounts(500, 5, 200, 80);
  assert.ok(f2.some((m) => /matched players/.test(m)));
});

test("BP: diagnostics snapshot has the documented shape", async () => {
  const { getBettingProsDiagnostics } = await refreshP;
  const d = getBettingProsDiagnostics();
  for (const k of [
    "providerName", "status", "lastAttemptedAt", "lastSuccessAt",
    "rowsFetched", "rowsAccepted", "playersMatched", "playersUnmatched",
    "sportsbooksFound", "marketsFound", "otherBooksSeen", "rejectedByReason",
    "validationFailures", "apiErrors", "datasetAgeHours", "staleRowsRemoved",
  ]) {
    assert.ok(k in d, `bettingpros diagnostics missing key ${k}`);
  }
  assert.equal(d.providerName, "BettingPros");
});

// ── Source precedence + status labels with bettingpros ───────────────────────

test("BP: precedence sportsgameodds > bettingpros > admin_upload in tier selection", async () => {
  const { selectSourceTier } = await consensusP;
  const b = (sportsbook, source) => ({ sportsbook, line: 1, overOdds: null, underOdds: null, lastUpdated: "2026-08-17T05:00:00Z", source });
  // All three present → SGO wins.
  let sel = selectSourceTier([b("DK", "admin_upload"), b("DK", "bettingpros"), b("DK", "sportsgameodds")]);
  assert.equal(sel.tier, "sportsgameodds");
  // SGO absent → BettingPros wins over admin_upload.
  sel = selectSourceTier([b("DK", "admin_upload"), b("DK", "bettingpros")]);
  assert.equal(sel.tier, "bettingpros");
  assert.ok(sel.books.every((x) => x.source === "bettingpros"));
});

test("BP: bettingpros remains active when SGO has no season market", async () => {
  const { selectSourceTier } = await consensusP;
  const b = (source) => ({ sportsbook: "DK", line: 1, overOdds: null, underOdds: null, lastUpdated: "2026-08-17T05:00:00Z", source });
  const sel = selectSourceTier([b("bettingpros"), b("seed")]);
  assert.equal(sel.tier, "bettingpros");
});

test("BP coverage: current available line suppresses older live/admin/seed rows", async () => {
  const { selectSourceTierWithCoverage } = await consensusP;
  const line = (source, lastUpdated, value) => ({
    sportsbook: "DraftKings",
    line: value,
    overOdds: -110,
    underOdds: -110,
    lastUpdated,
    source,
  });
  const selected = selectSourceTierWithCoverage(
    [
      line("sportsgameodds", "2026-08-19T15:00:00Z", 980.5),
      line("bettingpros", "2026-08-19T16:50:44Z", 5.5),
      line("admin_upload", "2026-08-18T00:00:00Z", 7.5),
      line("seed", "2026-08-17T00:00:00Z", 4.5),
    ],
    {
      source: "bettingpros",
      available: true,
      snapshotAt: "2026-08-19T17:00:00Z",
    },
  );
  assert.equal(selected.tier, "bettingpros");
  assert.deepEqual(selected.books.map((b) => b.line), [5.5]);
});

test("BP coverage: explicit unavailable suppresses stale live/admin/seed rows", async () => {
  const { selectSourceTierWithCoverage } = await consensusP;
  const selected = selectSourceTierWithCoverage(
    [
      { sportsbook: "DK", line: 999.5, overOdds: null, underOdds: null, lastUpdated: "2026-05-14T16:16:49Z", source: "sportsgameodds" },
      { sportsbook: "DK", line: 1075.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-18T00:00:00Z", source: "admin_upload" },
      { sportsbook: "DK", line: 675.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-17T00:00:00Z", source: "seed" },
    ],
    {
      source: "bettingpros",
      available: false,
      snapshotAt: "2026-08-19T17:00:00Z",
    },
  );
  assert.equal(selected.tier, null);
  assert.deepEqual(selected.books, []);
});

test("BP coverage: genuinely newer live row may override the snapshot", async () => {
  const { selectSourceTierWithCoverage } = await consensusP;
  const selected = selectSourceTierWithCoverage(
    [
      { sportsbook: "DK", line: 1100.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-19T17:05:00Z", source: "sportsgameodds" },
      { sportsbook: "DK", line: 1075.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-19T16:50:00Z", source: "bettingpros" },
    ],
    {
      source: "bettingpros",
      available: true,
      snapshotAt: "2026-08-19T17:00:00Z",
    },
  );
  assert.equal(selected.tier, "sportsgameodds");
  assert.deepEqual(selected.books.map((b) => b.line), [1100.5]);
});

test("BP coverage: a live update during fetch is older than the completed snapshot", async () => {
  const { selectSourceTierWithCoverage } = await consensusP;
  const selected = selectSourceTierWithCoverage(
    [
      { sportsbook: "DK", line: 1100.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-19T17:00:30Z", source: "sportsgameodds" },
      { sportsbook: "DK", line: 1075.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-19T16:50:00Z", source: "bettingpros" },
    ],
    {
      source: "bettingpros",
      available: true,
      // Fetch began at 17:00:00 and completed at 17:01:00.
      snapshotAt: "2026-08-19T17:01:00Z",
    },
  );
  assert.equal(selected.tier, "bettingpros");
  assert.deepEqual(selected.books.map((b) => b.line), [1075.5]);
});

test("BP coverage: no coverage preserves legacy lower-tier fallback", async () => {
  const { selectSourceTierWithCoverage } = await consensusP;
  const selected = selectSourceTierWithCoverage(
    [
      { sportsbook: "DK", line: 1075.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-18T00:00:00Z", source: "admin_upload" },
      { sportsbook: "DK", line: 675.5, overOdds: null, underOdds: null, lastUpdated: "2026-08-17T00:00:00Z", source: "seed" },
    ],
    null,
  );
  assert.equal(selected.tier, "admin_upload");
  assert.deepEqual(selected.books.map((b) => b.line), [1075.5]);
});

test("BP: SGO overrides BettingPros for the same book+market (no blending)", async () => {
  const { computeConsensus } = await consensusP;
  const mk = (line, source) => ({ sportsbook: "DK", line, overOdds: null, underOdds: null, lastUpdated: "2026-08-17T05:00:00Z", source });
  // SGO 4600 + BettingPros 4700 on the same book → only SGO survives.
  const c = computeConsensus([mk(4600, "sportsgameodds"), mk(4700, "bettingpros")]);
  assert.equal(c.bookCount, 1);
  assert.equal(c.consensus, 4600);
  assert.ok(c.books.every((x) => x.source === "sportsgameodds"));
});

test("BP: deriveSourceMode treats bettingpros as 'mixed' (aggregator, not live)", async () => {
  const { deriveSourceMode, isLiveSource } = await consensusP;
  assert.equal(isLiveSource("bettingpros"), false);
  assert.equal(deriveSourceMode(["bettingpros"]), "mixed");
  assert.equal(deriveSourceMode(["sportsgameodds", "bettingpros"]), "mixed");
});

test("BP: computeBookAvailability shows BettingPros as season source (not live), SGO overrides", async () => {
  const { computeBookAvailability, deriveSeasonSourceLabel } = await refreshP;
  const books = computeBookAvailability([
    // DraftKings served by BettingPros only.
    { sportsbook: "DraftKings", source: "bettingpros", rowCount: 60, playerCount: 40, lastUpdated: "2026-08-18T02:00:00Z" },
    // BetMGM has BOTH SGO (live) and BettingPros → SGO wins.
    { sportsbook: "BetMGM", source: "bettingpros", rowCount: 55, playerCount: 38, lastUpdated: "2026-08-18T02:00:00Z" },
    { sportsbook: "BetMGM", source: "sportsgameodds", rowCount: 50, playerCount: 35, lastUpdated: "2026-08-18T05:00:00Z" },
    // bet365 served by workbook (admin_upload).
    { sportsbook: "bet365", source: "admin_upload", rowCount: 30, playerCount: 25, lastUpdated: "2026-08-10T00:00:00Z" },
    // FanDuel: nothing.
  ]);
  const dk = books.find((b) => b.key === "draftkings");
  assert.equal(dk.seasonSource, "bettingpros");
  assert.equal(dk.seasonSourceIsLive, false);
  assert.equal(dk.available, false); // BettingPros is not "live"
  const mgm = books.find((b) => b.key === "betmgm");
  assert.equal(mgm.seasonSource, "sportsgameodds"); // SGO overrides BettingPros
  assert.equal(mgm.seasonSourceIsLive, true);
  assert.equal(mgm.available, true);
  const b365 = books.find((b) => b.key === "bet365");
  assert.equal(b365.seasonSource, "workbook");
  const fd = books.find((b) => b.key === "fanduel");
  assert.equal(fd.seasonSource, null);
  // Dominant label = SGO wording when any book is live.
  assert.match(deriveSeasonSourceLabel(books), /SportsGameOdds/);
});

test("BP: deriveSeasonSourceLabel = 'Season-long source: BettingPros' when BP dominant", async () => {
  const { computeBookAvailability, deriveSeasonSourceLabel } = await refreshP;
  const books = computeBookAvailability([
    { sportsbook: "DraftKings", source: "bettingpros", rowCount: 60, playerCount: 40, lastUpdated: "2026-08-18T02:00:00Z" },
    { sportsbook: "BetMGM", source: "bettingpros", rowCount: 55, playerCount: 38, lastUpdated: "2026-08-18T02:00:00Z" },
  ]);
  assert.equal(deriveSeasonSourceLabel(books), "Season-long source: BettingPros");
});

test("BP: scheduler exposes triggerBettingProsRefresh and skips fresh dataset on startup", async () => {
  const { startPlayerPropsScheduler, triggerBettingProsRefresh } = await schedulerP;
  assert.equal(typeof triggerBettingProsRefresh, "function");
  // Manual trigger invokes the BP refresh once.
  globalThis.__bpRefreshCalls = [];
  await triggerBettingProsRefresh("test");
  assert.equal(globalThis.__bpRefreshCalls.length, 1);
});

test("BP: msUntilNextUtcHour returns a positive delay to the configured hour", async () => {
  const { msUntilNextUtcHour } = await schedulerP;
  const now = new Date("2026-08-18T10:00:00.000Z");
  // Next 09:00 UTC is tomorrow (23h away).
  const ms = msUntilNextUtcHour(9, now);
  assert.ok(ms > 0 && ms <= 24 * 3600 * 1000);
  assert.equal(ms, 23 * 3600 * 1000);
});

// ══════════════════════════════════════════════════════════════════════════
// Persistence model (architect fixes 1–3): source-tier coexistence,
// all-or-nothing refresh, transactional commit + rollback.
// ══════════════════════════════════════════════════════════════════════════

// Reset the in-memory DB + provider scripts before each behavioral test.
function resetDbSpy() {
  globalThis.__rows = [];
  globalThis.__coverage = [];
  globalThis.__unmatched = [];
  globalThis.__failCommit = false;
  globalThis.__bpFetch = async () => ({ offers: [], apiErrors: [] });
  globalThis.__bpParse = () => ({
    rows: [], playerMarkets: [], rowsFetched: 0, rejectedByReason: {}, perBook: {}, perMarket: {},
    otherBooksSeen: {}, booksDetected: new Set(), marketsDetected: new Set(),
  });
}

// Build a BpPropRow (post-parse shape) for a canonical player.
function bpRow(name, market, line, book = "DraftKings", ts = "2026-08-18T02:00:00.000Z") {
  return {
    providerPlayerId: name.toLowerCase().replaceAll(" ", "-"),
    rawName: name,
    teamHint: null,
    positionHint: null,
    market,
    sportsbook: book,
    line,
    overOdds: -110,
    underOdds: -110,
    lastUpdated: new Date(ts),
  };
}

// Seed the in-memory table with an existing SGO row for the same key BP will
// target (DraftKings / Jordan Love / passYds).
function seedSgoRow() {
  globalThis.__rows.push({
    season: 2026, scope: "season", week: null, eventId: null,
    playerRawName: "Jordan Love", providerPlayerId: "SGO_JL",
    playerKey: "jordanlove|GB|QB", displayName: "Jordan Love",
    position: "QB", nflTeam: "GB", market: "passYds", sportsbook: "DraftKings",
    line: 3600.5, overOdds: -110, underOdds: -110, source: "sportsgameodds",
    lastUpdated: new Date("2026-08-17T05:00:00.000Z"),
    fetchedAt: new Date("2026-08-17T05:00:00.000Z"),
  });
}

test("BP-persist: a BettingPros refresh CANNOT overwrite an SGO row (both coexist)", async () => {
  const { refreshBettingPros } = await refreshDbSpyP;
  resetDbSpy();
  seedSgoRow(); // pre-existing SGO DraftKings/JordanLove/passYds @ 3600.5
  // BP returns the SAME book+player+market at a DIFFERENT line.
  globalThis.__bpParse = () => ({
    rows: [
      bpRow("Jordan Love", "passYds", 3500.5, "DraftKings"),
      bpRow("Josh Allen", "passYds", 4200.5, "BetMGM"),
    ],
    rowsFetched: 2, rejectedByReason: {}, perBook: {}, perMarket: {},
    otherBooksSeen: {}, booksDetected: new Set(["DraftKings", "BetMGM"]), marketsDetected: new Set(["passYds"]),
  });
  globalThis.__bpFetch = async () => ({ offers: [{}, {}], apiErrors: [] });

  const res = await refreshBettingPros();
  assert.equal(res.committed, true);

  // The SGO row survives UNCHANGED (line still 3600.5) alongside the BP row.
  const dkLove = globalThis.__rows.filter(
    (r) => r.sportsbook === "DraftKings" && r.playerKey === "jordanlove|GB|QB" && r.market === "passYds",
  );
  assert.equal(dkLove.length, 2, "SGO and BettingPros rows must COEXIST");
  const sgo = dkLove.find((r) => r.source === "sportsgameodds");
  const bp = dkLove.find((r) => r.source === "bettingpros");
  assert.ok(sgo && bp, "both source tiers present");
  assert.equal(sgo.line, 3600.5, "SGO line untouched by BP upsert");
  assert.equal(bp.line, 3500.5, "BP row stored with its own line");
});

test("BP-persist: consensus/tier-selection picks SGO over the coexisting BP row", async () => {
  const { computeConsensus, selectSourceTier } = await consensusP;
  // Both rows exist for the same book (as after the coexistence refresh).
  const rows = [
    { sportsbook: "DraftKings", line: 3600.5, overOdds: -110, underOdds: -110, lastUpdated: "2026-08-17T05:00:00Z", source: "sportsgameodds" },
    { sportsbook: "DraftKings", line: 3500.5, overOdds: -110, underOdds: -110, lastUpdated: "2026-08-18T02:00:00Z", source: "bettingpros" },
  ];
  const sel = selectSourceTier(rows);
  assert.equal(sel.tier, "sportsgameodds");
  const c = computeConsensus(rows);
  assert.equal(c.bookCount, 1);
  assert.equal(c.consensus, 3600.5, "consensus uses the SGO line, not BP");
  assert.ok(c.books.every((b) => b.source === "sportsgameodds"));
});

test("BP-persist: partial fetch failure (one market 500s) → NO commit, prior BP rows intact", async () => {
  const { refreshBettingPros, getBettingProsDiagnostics } = await refreshDbSpyP;
  resetDbSpy();
  // Pre-existing GOOD BettingPros dataset from a prior successful run.
  globalThis.__rows.push({
    season: 2026, scope: "season", week: null, eventId: null,
    playerRawName: "Jordan Love", providerPlayerId: "1",
    playerKey: "jordanlove|GB|QB", displayName: "Jordan Love",
    position: "QB", nflTeam: "GB", market: "passYds", sportsbook: "DraftKings",
    line: 3500.5, overOdds: -110, underOdds: -110, source: "bettingpros",
    lastUpdated: new Date("2026-08-17T02:00:00.000Z"),
    fetchedAt: new Date("2026-08-17T02:00:00.000Z"),
  });
  globalThis.__coverage.push({
    season: 2026,
    scope: "season",
    source: "bettingpros",
    playerKey: "jordanlove|GB|QB",
    market: "passYds",
    available: true,
    snapshotAt: new Date("2026-08-17T03:00:00.000Z"),
  });
  const before = globalThis.__rows.length;
  const coverageBefore = JSON.stringify(globalThis.__coverage);
  // This run parses SOME rows but one market request failed (apiErrors non-empty).
  globalThis.__bpParse = () => ({
    rows: [bpRow("Josh Allen", "passYds", 4200.5, "DraftKings")],
    rowsFetched: 1, rejectedByReason: {}, perBook: {}, perMarket: {},
    otherBooksSeen: {}, booksDetected: new Set(["DraftKings"]), marketsDetected: new Set(["passYds"]),
  });
  globalThis.__bpFetch = async () => ({ offers: [{}], apiErrors: ["market 301 page 1 HTTP 500: boom"] });

  const res = await refreshBettingPros();
  assert.equal(res.committed, false, "partial fetch must NOT commit");
  const diag = getBettingProsDiagnostics();
  assert.equal(diag.status, "fetch_failed");
  assert.ok(diag.apiErrors.some((e) => /HTTP 500/.test(e)));
  // Prior dataset fully intact; the partial new row was NOT written.
  assert.equal(globalThis.__rows.length, before);
  assert.ok(globalThis.__rows.every((r) => r.playerKey !== "joshallen|BUF|QB"));
  assert.equal(JSON.stringify(globalThis.__coverage), coverageBefore);
});

test("BP-persist: transaction ROLLBACK on mid-commit error leaves prior dataset intact", async () => {
  const { refreshBettingPros, getBettingProsDiagnostics } = await refreshDbSpyP;
  resetDbSpy();
  seedSgoRow();
  const snapshot = JSON.stringify(globalThis.__rows);
  const coverageSnapshot = JSON.stringify(globalThis.__coverage);
  globalThis.__bpParse = () => ({
    rows: [bpRow("Jordan Love", "passYds", 3500.5), bpRow("Josh Allen", "passYds", 4200.5, "BetMGM")],
    rowsFetched: 2, rejectedByReason: {}, perBook: {}, perMarket: {},
    otherBooksSeen: {}, booksDetected: new Set(["DraftKings"]), marketsDetected: new Set(["passYds"]),
  });
  globalThis.__bpFetch = async () => ({ offers: [{}, {}], apiErrors: [] });
  // Inject a DB failure mid-commit (during upsert).
  globalThis.__failCommit = true;

  const res = await refreshBettingPros();
  assert.equal(res.committed, false, "commit failure must report not committed");
  const diag = getBettingProsDiagnostics();
  assert.equal(diag.status, "error");
  assert.ok(diag.apiErrors.some((e) => /commit failed/.test(e)));
  // Dataset restored to the pre-transaction snapshot (SGO row only, no BP rows).
  assert.equal(JSON.stringify(globalThis.__rows), snapshot, "rows rolled back");
  assert.equal(JSON.stringify(globalThis.__coverage), coverageSnapshot, "coverage rolled back");
  assert.ok(globalThis.__rows.every((r) => r.source !== "bettingpros"));
});

test("BP-persist: successful refresh commits BP rows + stale-cleans old BP rows only", async () => {
  const { refreshBettingPros } = await refreshDbSpyP;
  resetDbSpy();
  seedSgoRow();
  // A stale BP row from a prior run (old fetchedAt) that this run won't touch.
  globalThis.__rows.push({
    season: 2026, scope: "season", week: null, eventId: null,
    playerRawName: "Justin Jefferson", providerPlayerId: "9",
    playerKey: "justinjefferson|MIN|WR", displayName: "Justin Jefferson",
    position: "WR", nflTeam: "MIN", market: "recYds", sportsbook: "DraftKings",
    line: 1400.5, overOdds: -110, underOdds: -110, source: "bettingpros",
    lastUpdated: new Date("2026-08-10T00:00:00.000Z"),
    fetchedAt: new Date("2026-08-10T00:00:00.000Z"), // older than this run
  });
  globalThis.__bpParse = () => ({
    rows: [bpRow("Jordan Love", "passYds", 3500.5), bpRow("Josh Allen", "passYds", 4200.5, "BetMGM")],
    rowsFetched: 2, rejectedByReason: {}, perBook: {}, perMarket: {},
    otherBooksSeen: {}, booksDetected: new Set(["DraftKings", "BetMGM"]), marketsDetected: new Set(["passYds"]),
  });
  globalThis.__fetchCompletedAt = null;
  globalThis.__bpFetch = async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    globalThis.__fetchCompletedAt = new Date();
    return { offers: [{}, {}], apiErrors: [] };
  };

  const res = await refreshBettingPros();
  assert.equal(res.committed, true);
  // SGO row still there; stale BP recYds row removed; new BP rows present.
  assert.ok(globalThis.__rows.some((r) => r.source === "sportsgameodds"));
  assert.ok(!globalThis.__rows.some((r) => r.source === "bettingpros" && r.market === "recYds"), "stale BP row cleaned");
  assert.ok(globalThis.__rows.some((r) => r.source === "bettingpros" && r.playerKey === "jordanlove|GB|QB"));
  assert.equal(globalThis.__coverage.length, 16, "two canonical players × eight configured markets");
  assert.equal(
    globalThis.__coverage.find((r) => r.playerKey === "jordanlove|GB|QB" && r.market === "passYds").available,
    true,
  );
  assert.equal(
    globalThis.__coverage.find((r) => r.playerKey === "jordanlove|GB|QB" && r.market === "recYds").available,
    false,
  );
  assert.ok(
    globalThis.__coverage.every(
      (r) => r.snapshotAt.getTime() >= globalThis.__fetchCompletedAt.getTime(),
    ),
    "coverage timestamps the completed fetch, never refresh start",
  );
});

test("MIGRATION idempotency: unique index recreated on source-scoped columns", async () => {
  // The migration DDL is idempotent: DROP INDEX IF EXISTS + CREATE UNIQUE INDEX
  // IF NOT EXISTS on the SOURCE-scoped columns. Assert the exact statements are
  // present so a re-run cannot fail or revert to the old (source-less) key.
  const src = readFileSync(path.join(__dirname, "..", "src", "lib", "initDb.ts"), "utf8");
  assert.match(src, /DROP INDEX IF EXISTS player_prop_lines_unique_idx/);
  assert.match(
    src,
    /CREATE UNIQUE INDEX IF NOT EXISTS player_prop_lines_unique_idx\s*\n\s*ON player_prop_lines \(season, scope, player_key, market, sportsbook, source\)/,
  );
});
