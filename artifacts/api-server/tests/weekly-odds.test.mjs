// Milestone 2 — Weekly SportsGameOdds board test suite (spec 21-item list).
// Run with: node --test tests/weekly-odds.test.mjs
// TS sources are bundled on the fly via esbuild, stubbing DB / logger / the
// provider network layer so no runtime deps or real API calls are needed.

// Weekly refresh hours + fast spacing for tests (before any config import).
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

// ── Loader for pure modules (provider parse + weekly pure fns). Stubs DB,
// logger, and drizzle-orm; leaves parse/best-line/week logic intact.
async function loadPure(entry) {
  const outdir = mkdtempSync(path.join(tmpdir(), "weekly-pure-"));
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
          b.onResolve({ filter: /@workspace\/db/ }, () => ({ path: "db-stub", namespace: "stub" }));
          b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: "drizzle-stub", namespace: "stub" }));
          b.onResolve({ filter: /\/logger(\.js)?$/ }, () => ({ path: "logger-stub", namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "db-stub")
              return {
                contents:
                  "export const db={};export const weeklyOddsLinesTable={};export const weeklyOddsBudgetTable={};export const weeklyOddsRefreshStateTable={};",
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

const weeklyP = loadPure("weekly.ts");
const providerP = loadPure("weeklyOddsProvider.ts");

// ── Loader for refresh with an in-memory DB spy + scripted provider. ─────────
// Provider inputs are scripted via globalThis.__weeklyFetch (returns the
// WeeklyFetchResult shape). The in-memory table is keyed by the unique index
// and supports transaction rollback + injectable mid-commit failure.
async function loadRefreshDbSpy() {
  const outdir = mkdtempSync(path.join(tmpdir(), "weekly-refresh-"));
  const outfile = path.join(outdir, "mod.mjs");
  await build({
    entryPoints: [path.join(SRC, "weekly.ts")],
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
          b.onResolve({ filter: /weeklyOddsProvider(\.js)?$/ }, () => ({ path: "prov-stub", namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "logger-stub")
              return { contents: "export const logger={info(){},warn(){},error(){}};", loader: "js" };
            if (args.path === "prov-stub")
              return {
                contents: `
                  export const WEEKLY_PROVIDER_NAME = "SportsGameOdds";
                  export async function fetchWeeklyEvents(window){
                    globalThis.__weeklyFetchArgs = window; // capture window for assertions
                    return globalThis.__weeklyFetch();
                  }
                  export async function fetchWeeklyUsage(){
                    globalThis.__weeklyUsageCalls = (globalThis.__weeklyUsageCalls || 0) + 1;
                    if(globalThis.__weeklyUsage === "unavailable") return null;
                    return globalThis.__weeklyUsage ?? {
                      tier: "amateur",
                      monthlyEntitiesUsed: 0,
                      monthlyEntitiesMax: 2500
                    };
                  }
                  export function weeklyRequestLimits(){
                    return { pageLimit: 50, maxPages: 2, maxEventEntities: 100 };
                  }
                  // Identity parse: the scripted fetch already returns parsed rows
                  // packaged into .events as { __rows } so we can bypass parsing.
                  export function parseWeeklyEvents(events){ return globalThis.__weeklyParse(events); }
                `,
                loader: "js",
              };
            if (args.path === "drizzle-mem")
              return {
                contents: `
                  export function eq(col, val){ return { __op:"eq", col: col && col.__name, val }; }
                  export function and(...xs){ return { __op:"and", xs }; }
                  export function inArray(col, vals){ return { __op:"inArray", col: col && col.__name, vals }; }
                  export function sql(strings, ...vals){ return { __sql:true, strings, vals }; }
                  sql.raw = () => ({ __sql:true });
                `,
                loader: "js",
              };
            return {
              contents: `
                const named = (n) => new Proxy({ __name:n }, { get:(t,p)=> (p in t? t[p] : { __name:p }) });
                const mkTable = (tn) => new Proxy({ __table:tn }, { get:(t,p)=> (p==="__table"? tn : named(String(p))) });
                export const weeklyOddsLinesTable = mkTable("weekly_odds_lines");
                export const weeklyOddsBudgetTable = mkTable("weekly_odds_budget");
                export const weeklyOddsRefreshStateTable = mkTable("weekly_odds_refresh_state");
                globalThis.__wrows = globalThis.__wrows || [];
                globalThis.__budget = globalThis.__budget || {}; // monthKey -> ledger row
                globalThis.__refreshState = globalThis.__refreshState || null;
                globalThis.__failCommit = false;
                const keyOf = (r)=> [r.providerEventId, r.marketKey, r.side, r.providerPlayerId ?? "", r.sportsbook].join("\\u0001");
                function tableOf(x){ return x && (x.__table || (x.__name && undefined)); }
                function makeHandle(){
                  let pending = null;
                  const h = {
                    select(cols){ pending={kind:"select", cols}; return h; },
                    from(tbl){ pending.tbl = tableOf(tbl); return h; },
                    where(w){ pending.where=w; if(pending.kind==="delete") return Promise.resolve(runDelete()); return Promise.resolve(runSelect()); },
                    insert(tbl){ pending={kind:"insert", tbl: tableOf(tbl)}; return h; },
                    values(v){ pending.values=v; return h; },
                    onConflictDoUpdate(spec){ doUpsert(pending, spec); return Promise.resolve(); },
                    delete(tbl){ pending={kind:"delete", tbl: tableOf(tbl)}; return h; },
                    then(res){ res(runSelect()); },
                  };
                  function newest(){ if(!globalThis.__wrows.length) return null; return globalThis.__wrows.map(r=>r.lastUpdated).sort().slice(-1)[0]; }
                  function runSelect(){
                    if(pending.tbl === "weekly_odds_budget"){
                      const preds = flatten(pending.where);
                      const mkPred = preds.find(p=>p.__op==="eq" && p.col==="monthKey");
                      const key = mkPred ? mkPred.val : null;
                      const row = key!=null ? globalThis.__budget[key] : null;
                      return row ? [ { ...row } ] : [];
                    }
                    if(pending.tbl === "weekly_odds_refresh_state"){
                      return globalThis.__refreshState ? [ { ...globalThis.__refreshState } ] : [];
                    }
                    return [{ newest: newest() }];
                  }
                  function doUpsert(p, spec){
                    const vals = Array.isArray(p.values) ? p.values : [p.values];
                    if(p.tbl === "weekly_odds_budget"){
                      // Budget ledger upsert (absolute reconciled usage + run count).
                      for(const v of vals){
                        const key = v.monthKey;
                        const cur = globalThis.__budget[key];
                        if(!cur){
                          globalThis.__budget[key] = { monthKey:key, estimatedEntities: v.estimatedEntities||0, runCount: v.runCount||0, lastUsageObserved: v.lastUsageObserved ?? null };
                        } else {
                          cur.estimatedEntities = v.estimatedEntities||0;
                          cur.runCount = (cur.runCount||0) + (v.runCount||0);
                          if(v.lastUsageObserved != null) cur.lastUsageObserved = v.lastUsageObserved;
                        }
                      }
                      return;
                    }
                    if(p.tbl === "weekly_odds_refresh_state"){
                      for(const v of vals){
                        globalThis.__refreshState = {
                          ...(globalThis.__refreshState || {}),
                          ...v,
                          lastSuccessAt:
                            v.lastSuccessAt ??
                            globalThis.__refreshState?.lastSuccessAt ??
                            null,
                        };
                      }
                      return;
                    }
                    if(globalThis.__failCommit) throw new Error("injected mid-commit failure");
                    // Simulate DB now(): freshly upserted rows get fetched_at =
                    // the run's startedAt (the test's __nowForDelete) when set, so
                    // the fetched_at<startedAt cleanup guard never deletes them.
                    const upNow = globalThis.__nowForDelete ? new Date(globalThis.__nowForDelete) : new Date();
                    for(const r of vals){
                      const withDef = { ...r, fetchedAt: upNow };
                      const i = globalThis.__wrows.findIndex(x=>keyOf(x)===keyOf(withDef));
                      if(i>=0) globalThis.__wrows[i] = { ...globalThis.__wrows[i], ...withDef, fetchedAt: upNow };
                      else globalThis.__wrows.push(withDef);
                    }
                  }
                  function flatten(w){ if(!w) return []; if(w.__op==="and") return w.xs.flatMap(flatten); if(w.__op||w.__sql) return [w]; return []; }
                  function runDelete(){
                    // Per-event-scoped cleanup: (season=X AND providerEventId IN [...] AND fetched_at < startedAt).
                    // We enforce eq + inArray(providerEventId) exactly. For the
                    // fetched_at<startedAt SQL fragment we compare against
                    // globalThis.__nowForDelete when a test sets it; a row is only
                    // deleted when it is BOTH in-scope AND older than that cutoff.
                    // Out-of-scope rows (other events / archived weeks) are NEVER
                    // touched - proving we never blanket-wipe per season.
                    const preds = flatten(pending.where);
                    const eqPreds = preds.filter(p=>p.__op==="eq");
                    const inPred = preds.find(p=>p.__op==="inArray");
                    const hasSql = preds.some(p=>p.__sql);
                    const cutoff = globalThis.__nowForDelete ? new Date(globalThis.__nowForDelete).getTime() : null;
                    const before = globalThis.__wrows.length;
                    globalThis.__wrows = globalThis.__wrows.filter(r=>{
                      const eqMatch = eqPreds.every(p=>String(r[p.col])===String(p.val));
                      const inMatch = !inPred || (inPred.vals||[]).map(String).includes(String(r[inPred.col]));
                      const inScope = eqMatch && inMatch;
                      if(!inScope) return true; // out of scope: always keep
                      // In scope: apply the fetched_at<startedAt guard when the test
                      // provides a cutoff; otherwise keep (can't evaluate the fragment).
                      if(hasSql && cutoff != null){
                        const ft = r.fetchedAt ? new Date(r.fetchedAt).getTime() : Infinity;
                        return !(ft < cutoff); // delete only strictly-older in-scope rows
                      }
                      return true;
                    });
                    return { rowCount: before - globalThis.__wrows.length };
                  }
                  return h;
                }
                export const db = {
                  select(c){ return makeHandle().select(c); },
                  insert(t){ return makeHandle().insert(t); },
                  delete(t){ return makeHandle().delete(t); },
                  async transaction(fn){
                    const snap = globalThis.__wrows.map(r=>({...r}));
                    const stateSnap = globalThis.__refreshState ? {...globalThis.__refreshState} : null;
                    const tx = {
                      insert(t){ return makeHandle().insert(t); },
                      delete(t){ return makeHandle().delete(t); },
                      select(c){ return makeHandle().select(c); },
                    };
                    try { return await fn(tx); }
                    catch(e){ globalThis.__wrows = snap; globalThis.__refreshState = stateSnap; throw e; }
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
const refreshP = loadRefreshDbSpy();

// Build a minimal SGO match event for parse tests.
function mkEvent(over = {}) {
  return {
    eventID: "EVT1",
    leagueID: "NFL",
    type: "match",
    info: { seasonWeek: "Week 5" },
    status: { startsAt: "2026-10-08T00:00:00.000Z", completed: false },
    teams: {
      home: { names: { short: "KC" }, teamID: "KANSAS_CITY_CHIEFS_NFL" },
      away: { names: { short: "CIN" }, teamID: "CINCINNATI_BENGALS_NFL" },
    },
    players: {
      JAMARR_CHASE_1_NFL: { playerID: "JAMARR_CHASE_1_NFL", name: "Ja'Marr Chase", teamID: "CINCINNATI_BENGALS_NFL" },
    },
    odds: {
      "points-away-game-ml-away": { oddID: "points-away-game-ml-away", statID: "points", statEntityID: "away", periodID: "game", betTypeID: "ml", sideID: "away", byBookmaker: { draftkings: { odds: "+120", available: true }, fanduel: { odds: "+110", available: true } } },
      "points-home-game-ml-home": { oddID: "points-home-game-ml-home", statID: "points", statEntityID: "home", periodID: "game", betTypeID: "ml", sideID: "home", byBookmaker: { draftkings: { odds: "-140", available: true }, betmgm: { odds: "-135", available: true } } },
      "points-away-game-sp-away": { oddID: "points-away-game-sp-away", statID: "points", statEntityID: "away", periodID: "game", betTypeID: "sp", sideID: "away", byBookmaker: { draftkings: { odds: "-110", spread: "+3", available: true }, fanduel: { odds: "-110", spread: "+3.5", available: true } } },
      "points-all-game-ou-over": { oddID: "points-all-game-ou-over", statID: "points", statEntityID: "all", periodID: "game", betTypeID: "ou", sideID: "over", byBookmaker: { draftkings: { odds: "-108", overUnder: "47.5", available: true }, betmgm: { odds: "-110", overUnder: "47", available: true }, ...over } },
      "points-all-game-ou-under": { oddID: "points-all-game-ou-under", statID: "points", statEntityID: "all", periodID: "game", betTypeID: "ou", sideID: "under", byBookmaker: { draftkings: { odds: "-112", overUnder: "47.5", available: true } } },
      "receiving_yards-JAMARR_CHASE_1_NFL-game-ou-over": { oddID: "receiving_yards-JAMARR_CHASE_1_NFL-game-ou-over", statID: "receiving_yards", statEntityID: "JAMARR_CHASE_1_NFL", periodID: "game", betTypeID: "ou", sideID: "over", byBookmaker: { draftkings: { odds: "-115", overUnder: "82.5", available: true }, fanduel: { odds: "-110", overUnder: "83.5", available: true } } },
      "receiving_yards-JAMARR_CHASE_1_NFL-game-ou-under": { oddID: "receiving_yards-JAMARR_CHASE_1_NFL-game-ou-under", statID: "receiving_yards", statEntityID: "JAMARR_CHASE_1_NFL", periodID: "game", betTypeID: "ou", sideID: "under", byBookmaker: { draftkings: { odds: "-105", overUnder: "82.5", available: true } } },
      // A non-supported book (should be counted as other, not ingested).
      "points-away-game-ml-away-extra": { oddID: "x", statID: "points", statEntityID: "away", periodID: "game", betTypeID: "ml", sideID: "away", byBookmaker: { espnbet: { odds: "+118", available: true } } },
    },
  };
}

// ── 4. Event ingestion / 5. Game identification / 6. Sportsbook id ────────────
test("[4/5/6] parses events, teams, and only supported sportsbooks", async () => {
  const { parseWeeklyEvents } = await providerP;
  const r = parseWeeklyEvents([mkEvent()]);
  assert.equal(r.eventsParsed, 1);
  const anyRow = r.rows[0];
  assert.equal(anyRow.homeTeam, "KC");
  assert.equal(anyRow.awayTeam, "CIN");
  // Only our four book keys appear; espnbet counted as "other".
  const books = new Set(r.rows.map((x) => x.sportsbook));
  for (const b of books) assert.ok(["draftkings", "fanduel", "betmgm", "bet365"].includes(b), b);
  assert.ok(r.otherBooksSeen.espnbet >= 1);
});

test("[main-line] provider main/alternate designations are fail-closed", async () => {
  const { parseWeeklyEvents } = await providerP;
  const base = mkEvent();
  base.odds["points-all-game-ou-over"].main = true;
  base.odds["points-all-game-ou-over"].byBookmaker.betmgm.main = true;
  base.odds["noncanonical-main"] = {
    oddID: "provider-offer-noncanonical",
    statID: "points",
    statEntityID: "home",
    periodID: "game",
    betTypeID: "sp",
    sideID: "home",
    byBookmaker: {
      draftkings: { odds: "-110", spread: "-2.5", main: true },
      betmgm: { odds: "-110", spread: "-2.5", main: true, alternate: true },
    },
  };
  base.odds["points-all-game-ou-under"].alternate = true;
  base.odds["points-home-game-ml-home"].byBookmaker.betmgm = {
    odds: "-135",
    alternate: true,
  };
  const rows = parseWeeklyEvents([base]).rows;
  assert.ok(rows.some((r) => r.marketKey === "total" && r.side === "over" && r.sportsbook === "betmgm"));
  assert.ok(rows.some((r) => r.marketKey === "spread" && r.side === "home" && r.sportsbook === "draftkings" && r.line === -2.5));
  assert.equal(rows.some((r) => r.marketKey === "spread" && r.side === "home" && r.sportsbook === "betmgm" && r.line === -2.5), false);
  assert.equal(rows.some((r) => r.marketKey === "total" && r.side === "under"), false);
  assert.equal(rows.some((r) => r.marketKey === "moneyline" && r.side === "home" && r.sportsbook === "betmgm"), false);
});

test("[main-line] unmarked canonical rows are admitted, noncanonical rows are rejected, and permutations agree", async () => {
  const { parseWeeklyEvents } = await providerP;
  const canonical = mkEvent();
  const noncanonical = {
    ...mkEvent(),
    odds: {
      mystery: {
        oddID: "provider-offer-1",
        statID: "points",
        statEntityID: "home",
        periodID: "game",
        betTypeID: "sp",
        sideID: "home",
        byBookmaker: { draftkings: { odds: "-110", spread: "-2.5" } },
      },
    },
  };
  const one = parseWeeklyEvents([canonical, noncanonical]);
  const reversed = parseWeeklyEvents([noncanonical, canonical]);
  assert.ok(one.rows.some((r) => r.marketKey === "moneyline" && r.side === "away"));
  assert.equal(one.rows.some((r) => r.line === -2.5), false);
  assert.deepEqual(
    one.rows.map((r) => [r.marketKey, r.side, r.sportsbook, r.line, r.odds]).sort(),
    reversed.rows.map((r) => [r.marketKey, r.side, r.sportsbook, r.line, r.odds]).sort(),
  );
});

test("[main-line] residual DB-key duplicates collapse only when quote-equivalent", async () => {
  const { dedupeWeeklyRows } = await weeklyP;
  const row = {
    providerEventId: "EVT1", marketKey: "spread", side: "home",
    providerPlayerId: "", sportsbook: "draftkings", line: -2.5, odds: -110,
    playerName: null, marketClass: "game", lastUpdated: new Date("2026-10-01T00:00:00Z"),
  };
  const newer = { ...row, lastUpdated: new Date("2026-10-01T01:00:00Z") };
  assert.equal(dedupeWeeklyRows([newer, row]).length, 1);
  assert.equal(dedupeWeeklyRows([newer, row])[0].lastUpdated.toISOString(), newer.lastUpdated.toISOString());
  assert.throws(() => dedupeWeeklyRows([row, { ...row, line: -3 }]), /conflicting weekly rows/);
});

test("[main-line] explicit main outranks conflicting canonical fallbacks in every order", async () => {
  const { parseWeeklyEvents } = await providerP;
  const canonical = (line, odds) => ({
    oddID: "points-home-game-sp-home", statID: "points", statEntityID: "home",
    periodID: "game", betTypeID: "sp", sideID: "home",
    byBookmaker: { draftkings: { spread: String(line), odds: String(odds), available: true, lastUpdatedAt: "2026-10-01T00:00:00Z" } },
  });
  const explicit = {
    oddID: "provider-main-offer", statID: "points", statEntityID: "home",
    periodID: "game", betTypeID: "sp", sideID: "home", main: true,
    byBookmaker: { draftkings: { spread: "-1.5", odds: "-105", available: false, lastUpdatedAt: "2026-10-02T03:04:05Z" } },
  };
  const offers = [canonical(-2.5, -110), canonical(-3, -115), explicit];
  for (let mainAt = 0; mainAt < 3; mainAt++) {
    const ordered = offers.filter((x) => x !== explicit);
    ordered.splice(mainAt, 0, explicit);
    const event = mkEvent();
    event.odds = Object.fromEntries(ordered.map((odd, i) => [`offer-${i}`, odd]));
    const rows = parseWeeklyEvents([event]).rows;
    assert.equal(rows.length, 1);
    assert.deepEqual(
      {
        book: rows[0].sportsbook, line: rows[0].line, odds: rows[0].odds,
        playerName: rows[0].playerName, playerId: rows[0].providerPlayerId,
        available: rows[0].available, timestamp: rows[0].lastUpdated.toISOString(),
      },
      {
        book: "draftkings", line: -1.5, odds: -105, playerName: null,
        playerId: "", available: false, timestamp: "2026-10-02T03:04:05.000Z",
      },
    );
  }
});

test("[main-line] bookmaker main outranks canonical fallback; equal explicit conflicts reject", async () => {
  const { parseWeeklyEvents } = await providerP;
  const event = mkEvent();
  event.odds = {
    canonical: {
      oddID: "points-home-game-sp-home", statID: "points", statEntityID: "home",
      periodID: "game", betTypeID: "sp", sideID: "home",
      byBookmaker: { draftkings: { spread: "-3", odds: "-110" } },
    },
    bookMain: {
      oddID: "book-designated", statID: "points", statEntityID: "home",
      periodID: "game", betTypeID: "sp", sideID: "home",
      byBookmaker: { draftkings: { spread: "-2", odds: "-105", main: true } },
    },
  };
  let rows = parseWeeklyEvents([event]).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].line, -2);
  assert.equal(rows[0].odds, -105);

  event.odds.otherMain = {
    ...event.odds.bookMain,
    oddID: "other-designated",
    byBookmaker: { draftkings: { spread: "-1", odds: "-101", main: true } },
  };
  rows = parseWeeklyEvents([event]).rows;
  assert.equal(rows.length, 0);
});

// ── 7. Moneyline ─────────────────────────────────────────────────────────────
test("[7] moneyline rows carry no line and correct sides", async () => {
  const { parseWeeklyEvents } = await providerP;
  const r = parseWeeklyEvents([mkEvent()]);
  const ml = r.rows.filter((x) => x.marketKey === "moneyline");
  assert.ok(ml.length >= 3);
  for (const m of ml) assert.equal(m.line, null);
  assert.ok(ml.some((m) => m.side === "away" && m.sportsbook === "draftkings" && m.odds === 120));
});

// ── 8. Spread ────────────────────────────────────────────────────────────────
test("[8] spread rows carry points + price", async () => {
  const { parseWeeklyEvents } = await providerP;
  const r = parseWeeklyEvents([mkEvent()]);
  const sp = r.rows.filter((x) => x.marketKey === "spread");
  assert.ok(sp.length >= 2);
  const fd = sp.find((x) => x.sportsbook === "fanduel");
  assert.equal(fd.line, 3.5);
  assert.equal(fd.odds, -110);
});

// ── 9. Total ─────────────────────────────────────────────────────────────────
test("[9] total rows distinguish line from odds", async () => {
  const { parseWeeklyEvents } = await providerP;
  const r = parseWeeklyEvents([mkEvent()]);
  const over = r.rows.filter((x) => x.marketKey === "total" && x.side === "over");
  const dk = over.find((x) => x.sportsbook === "draftkings");
  assert.equal(dk.line, 47.5);
  assert.equal(dk.odds, -108);
});

// ── 10. Player props (+ grouping/category) ───────────────────────────────────
test("[10] player props parse with player + category", async () => {
  const { parseWeeklyEvents, categoryForMarket } = await providerP;
  const r = parseWeeklyEvents([mkEvent()]);
  const props = r.rows.filter((x) => x.marketClass === "player_prop");
  assert.ok(props.length >= 2);
  assert.equal(props[0].playerName, "Ja'Marr Chase");
  assert.equal(props[0].marketKey, "recYds");
  assert.equal(props[0].category, "receiving");
  assert.equal(categoryForMarket("passYds"), "passing");
  assert.equal(categoryForMarket("rushTds"), "rushing");
});

// ── 11. Missing sportsbook ───────────────────────────────────────────────────
test("[11] a book absent from a market is simply not emitted (never fabricated)", async () => {
  const { parseWeeklyEvents } = await providerP;
  const r = parseWeeklyEvents([mkEvent()]);
  // total 'under' only has draftkings in the fixture — no betmgm/fanduel rows.
  const under = r.rows.filter((x) => x.marketKey === "total" && x.side === "under");
  assert.deepEqual(new Set(under.map((x) => x.sportsbook)), new Set(["draftkings"]));
});

test("[quota-cap] request pagination cannot exceed the admitted reservation", async () => {
  const { weeklyRequestLimits } = await providerP;
  const limits = weeklyRequestLimits();
  assert.ok(limits.pageLimit >= 1);
  assert.ok(limits.maxPages >= 1);
  assert.equal(limits.maxEventEntities, limits.pageLimit * limits.maxPages);
  assert.ok(
    limits.maxEventEntities <= 450,
    "event entity cap must fit inside the pre-call reservation",
  );
});

// ── 12. Missing market ───────────────────────────────────────────────────────
test("[12] an event without a market yields null in the board", async () => {
  const { buildBoard } = await weeklyP;
  const rows = [
    { providerEventId: "E", season: 2026, week: 5, weekType: "regular", eventStart: new Date("2026-10-08T00:00:00Z"), homeTeam: "KC", awayTeam: "CIN", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -140, available: true, lastUpdated: new Date(), fetchedAt: new Date() },
  ];
  const active = { season: 2026, week: 5, weekType: "regular", weekLabel: "Week 5" };
  const board = buildBoard(rows, active, "live", null, null);
  assert.equal(board.events[0].markets.moneyline !== null, true);
  assert.equal(board.events[0].markets.spread, null);
  assert.equal(board.events[0].markets.total, null);
});

// ── 13. Best available OVER line ─────────────────────────────────────────────
test("[13] bestTotalOver prefers the highest line, then better price", async () => {
  const { bestTotalOver } = await weeklyP;
  // Highest line wins regardless of price.
  assert.equal(
    bestTotalOver([
      { book: "a", line: 47, odds: -105 },
      { book: "b", line: 47.5, odds: -110 },
    ]),
    "b",
  );
  // Tie on line → better (higher) price.
  assert.equal(
    bestTotalOver([
      { book: "a", line: 47.5, odds: -110 },
      { book: "b", line: 47.5, odds: -105 },
    ]),
    "b",
  );
});

// ── 14. Best available UNDER line ────────────────────────────────────────────
test("[14] bestTotalUnder prefers the lowest line, then better price", async () => {
  const { bestTotalUnder } = await weeklyP;
  assert.equal(
    bestTotalUnder([
      { book: "a", line: 47, odds: -115 },
      { book: "b", line: 47.5, odds: -105 },
    ]),
    "a",
  );
  assert.equal(
    bestTotalUnder([
      { book: "a", line: 47, odds: -115 },
      { book: "b", line: 47, odds: -108 },
    ]),
    "b",
  );
});

// ── 15. Different lines + different odds (no simplistic -105<-110) ───────────
test("[15] never treats better odds at a worse line as dominant", async () => {
  const { bestTotalOver, bestMoneyline, bestSpread } = await weeklyP;
  // OVER: b has better price (-105) but a worse line (47) than a (47.5 @ -110).
  // Line dominance wins → a. (No simplistic odds comparison.)
  assert.equal(
    bestTotalOver([
      { book: "a", line: 47.5, odds: -110 },
      { book: "b", line: 47, odds: -105 },
    ]),
    "a",
  );
  // Moneyline: higher American number is always better.
  assert.equal(bestMoneyline([{ book: "a", odds: -140 }, { book: "b", odds: -135 }]), "b");
  // Spread: better points win over better price.
  assert.equal(
    bestSpread([
      { book: "a", line: 3, odds: -105 },
      { book: "b", line: 3.5, odds: -115 },
    ]),
    "b",
  );
  // Tie ML → null (no single dominant book).
  assert.equal(bestMoneyline([{ book: "a", odds: 110 }, { book: "b", odds: 110 }]), null);
});

// ── 1. Current week detection ────────────────────────────────────────────────
test("[1] determineActiveWeek picks the earliest upcoming slate", async () => {
  const { determineActiveWeek } = await weeklyP;
  const now = new Date("2026-10-07T12:00:00Z"); // Wed of week 5
  const rows = [
    { week: 5, weekType: "regular", eventStart: new Date("2026-10-08T00:00:00Z") },
    { week: 6, weekType: "regular", eventStart: new Date("2026-10-15T00:00:00Z") },
  ];
  const active = determineActiveWeek(rows, now);
  assert.equal(active.week, 5);
  assert.equal(active.weekType, "regular");
  assert.equal(active.weekLabel, "Week 5");
});

test("[1b] preseason is labeled honestly", async () => {
  const { determineActiveWeek, weekTypeForDate, weekLabel } = await weeklyP;
  assert.equal(weekTypeForDate(new Date("2026-08-21T00:00:00Z")), "preseason");
  assert.equal(weekLabel(2, "preseason"), "Preseason Week 2");
  const active = determineActiveWeek(
    [{ week: 2, weekType: "preseason", eventStart: new Date("2026-08-21T00:00:00Z") }],
    new Date("2026-08-18T00:00:00Z"),
  );
  assert.equal(active.weekLabel, "Preseason Week 2");
});

// ── 2. Tuesday rollover ──────────────────────────────────────────────────────
test("[2] Tuesday 2AM CT boundary rolls the active week", async () => {
  const { currentWeekBoundary, nextWeekBoundary } = await weeklyP;
  // Monday → boundary is the prior Tuesday.
  const mon = new Date("2026-10-05T18:00:00Z"); // Mon
  const b1 = currentWeekBoundary(mon);
  assert.equal(b1.getUTCDay(), 2); // Tuesday in UTC (02:00 CT = 07:00/08:00 UTC)
  // Just after Tuesday 2AM CT → boundary is that same Tuesday.
  const tueAfter = new Date("2026-10-06T08:30:00Z"); // Tue 03:30 CDT
  const b2 = currentWeekBoundary(tueAfter);
  assert.ok(b2.getTime() > b1.getTime());
  // Next boundary is ~7 days later.
  const nb = nextWeekBoundary(mon);
  const days = (nb.getTime() - b1.getTime()) / 86_400_000;
  assert.ok(days >= 6.8 && days <= 7.2, `days=${days}`);
});

// ── 3. Upcoming week handling (cached but not active) ────────────────────────
test("[3] upcoming week is ingested but not shown until it is the active slate", async () => {
  const { buildBoard, determineActiveWeek } = await weeklyP;
  const now = new Date("2026-10-07T12:00:00Z");
  const rows = [
    { providerEventId: "W5", season: 2026, week: 5, weekType: "regular", eventStart: new Date("2026-10-08T00:00:00Z"), homeTeam: "KC", awayTeam: "CIN", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -140, available: true, lastUpdated: new Date(), fetchedAt: new Date() },
    { providerEventId: "W6", season: 2026, week: 6, weekType: "regular", eventStart: new Date("2026-10-15T00:00:00Z"), homeTeam: "BUF", awayTeam: "NYJ", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -200, available: true, lastUpdated: new Date(), fetchedAt: new Date() },
  ];
  const active = determineActiveWeek(rows, now);
  const board = buildBoard(rows, active, "live", null, null);
  assert.equal(board.week, 5);
  assert.equal(board.eventCount, 1); // only week-5 event on the active board
  assert.equal(board.events[0].eventId, "W5");
});

// ── 16. Provider errors → no commit, dataset preserved ───────────────────────
test("[16] provider error yields fetch_failed, no commit, cached rows intact", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics } = await refreshP;
  globalThis.__wrows = [
    { providerEventId: "OLD", marketKey: "moneyline", side: "home", providerPlayerId: "", sportsbook: "draftkings", season: 2026, week: 5, weekType: "regular", eventStart: new Date("2026-10-08T00:00:00Z"), homeTeam: "KC", awayTeam: "CIN", marketClass: "game", category: "game", playerName: null, line: null, odds: -140, available: true, lastUpdated: new Date("2026-10-01T00:00:00Z"), fetchedAt: new Date("2026-10-01T00:00:00Z") },
  ];
  globalThis.__failCommit = false;
  globalThis.__weeklyFetch = async () => ({ events: [], usage: null, apiErrors: ["events(match) HTTP 500: boom"], rateLimited: false, objectsReturned: 0, notice: null });
  const res = await refreshWeeklyOdds(new Date("2026-10-07T13:00:00Z"));
  assert.equal(res.committed, false);
  assert.equal(getWeeklyDiagnostics().status, "fetch_failed");
  assert.equal(globalThis.__wrows.length, 1); // preserved
});

// ── 17. Rate limiting → rate_limited status + backoff, no commit ─────────────
test("[17] 429 sets rate_limited, schedules backoff, no commit", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics } = await refreshP;
  globalThis.__wrows = [];
  globalThis.__weeklyFetch = async () => ({ events: [], usage: null, apiErrors: ["events(match) HTTP 429: slow down"], rateLimited: true, objectsReturned: 0, notice: null });
  // Distinct year past any prior test's backoff window (max 1h) so this run is
  // never gated by earlier refresh tests sharing module state.
  const now = new Date("2027-10-07T13:00:00Z");
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.committed, false);
  const d = getWeeklyDiagnostics();
  assert.equal(d.status, "rate_limited");
  assert.ok(d.rateLimited);
  assert.ok(d.consecutiveFailures >= 1);
  assert.ok(d.nextEligibleAt && new Date(d.nextEligibleAt).getTime() > now.getTime());
});

// ── 18. Stale data → honest board status ─────────────────────────────────────
test("[18] computeBoardStatus reports stale with age when rows are old", async () => {
  const { computeBoardStatus } = await weeklyP;
  const diag = { status: "success", lastSuccessAt: "x", rateLimited: false };
  const fresh = computeBoardStatus(diag, 1, true);
  assert.equal(fresh.status, "live");
  const stale = computeBoardStatus(diag, 48, true);
  assert.equal(stale.status, "stale");
  assert.ok(stale.note.includes("cached"));
  const empty = computeBoardStatus({ status: "idle", lastSuccessAt: null, rateLimited: false }, null, false);
  assert.equal(empty.status, "unavailable");
});

test("[18b] cold process (idle in-memory) serves 'live' when persisted rows are fresh", async () => {
  const { computeBoardStatus, persistedLastSuccessfulUpdate, persistedAgeHours } = await weeklyP;
  // Simulate a restart: no in-memory success, but fresh committed rows exist.
  const coldDiag = { status: "idle", lastSuccessAt: null, rateLimited: false };
  const now = new Date("2026-08-18T04:00:00Z").getTime();
  const rows = [
    { fetchedAt: new Date("2026-08-18T03:16:34Z"), lastUpdated: new Date("2026-08-18T03:15:00Z") },
    { fetchedAt: new Date("2026-08-18T03:16:00Z"), lastUpdated: new Date("2026-08-18T03:14:00Z") },
  ];
  const last = persistedLastSuccessfulUpdate(rows);
  assert.equal(last, "2026-08-18T03:16:34.000Z"); // max(fetched_at), not null
  const age = persistedAgeHours(rows, now); // ~0.72h
  assert.ok(age !== null && age < 1);
  const res = computeBoardStatus(coldDiag, age, true);
  assert.equal(res.status, "live"); // NOT demoted to stale after restart
  assert.equal(res.note, null);
  // Empty rows → null last-update (honest).
  assert.equal(persistedLastSuccessfulUpdate([]), null);
  assert.equal(persistedAgeHours([], now), null);
});

test("[18c] persisted provider failure overrides a fresh cached-row status after restart", async () => {
  const { getBoard } = await refreshP;
  globalThis.__wrows = [
    {
      providerEventId: "PERSISTED",
      marketKey: "moneyline",
      side: "home",
      providerPlayerId: "",
      sportsbook: "draftkings",
      season: 2026,
      week: 5,
      weekType: "regular",
      eventStart: new Date("2026-10-08T00:00:00Z"),
      homeTeam: "KC",
      awayTeam: "CIN",
      marketClass: "game",
      category: "game",
      playerName: null,
      line: null,
      odds: -140,
      available: true,
      lastUpdated: new Date(),
      fetchedAt: new Date(),
    },
  ];
  globalThis.__refreshState = {
    key: "weekly",
    status: "fetch_failed",
    lastAttemptedAt: new Date(),
    lastSuccessAt: new Date(),
    statusNote: "The provider refresh failed; showing cached lines.",
    consecutiveFailures: 1,
    nextEligibleAt: null,
    detectedSeason: 2026,
    detectedWeek: 5,
    detectedWeekType: "regular",
    detectedWeekLabel: "Week 5",
  };
  const board = await getBoard(2026);
  assert.equal(board.status, "error");
  assert.match(board.statusNote, /showing cached lines/i);
});

// ── Successful commit path ───────────────────────────────────────────────────
test("[commit] a clean fetch upserts weekly rows transactionally", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics } = await refreshP;
  globalThis.__wrows = [];
  globalThis.__failCommit = false;
  const parsedRows = [
    { providerEventId: "E1", homeTeam: "KC", awayTeam: "CIN", eventStart: new Date("2026-10-08T00:00:00Z"), seasonWeekLabel: "Week 5", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -140, available: true, lastUpdated: new Date("2026-10-07T12:00:00Z") },
    { providerEventId: "E1", homeTeam: "KC", awayTeam: "CIN", eventStart: new Date("2026-10-08T00:00:00Z"), seasonWeekLabel: "Week 5", marketKey: "total", marketClass: "game", side: "over", category: "game", playerName: null, providerPlayerId: "", sportsbook: "betmgm", line: 47, odds: -110, available: true, lastUpdated: new Date("2026-10-07T12:00:00Z") },
  ];
  globalThis.__weeklyFetch = async () => ({ events: [{ __rows: parsedRows }], usage: { tier: "amateur", monthlyEntitiesUsed: 100, monthlyEntitiesMax: 2500 }, apiErrors: [], rateLimited: false, objectsReturned: 12, notice: null });
  globalThis.__weeklyParse = () => ({ rows: parsedRows, eventsParsed: 1, booksDetected: new Set(["draftkings", "betmgm"]), otherBooksSeen: {}, marketsDetected: new Set(["moneyline", "total"]), rejectedByReason: {} });
  const res = await refreshWeeklyOdds(new Date("2028-10-07T13:00:00Z"));
  assert.equal(res.committed, true);
  assert.equal(res.rows, 2);
  assert.equal(globalThis.__wrows.length, 2);
  const d = getWeeklyDiagnostics();
  assert.equal(d.status, "success");
  assert.equal(d.entityCostEstimate, 12);
  assert.equal(d.detectedWeek.week, 5);
});

// ── Transaction rollback on mid-commit error ─────────────────────────────────
test("[rollback] a mid-commit DB error rolls back, dataset preserved", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics } = await refreshP;
  globalThis.__wrows = [
    { providerEventId: "KEEP", marketKey: "moneyline", side: "home", providerPlayerId: "", sportsbook: "draftkings", season: 2026, week: 5, weekType: "regular", eventStart: null, homeTeam: "A", awayTeam: "B", marketClass: "game", category: "game", playerName: null, line: null, odds: -110, available: true, lastUpdated: new Date("2026-10-01T00:00:00Z"), fetchedAt: new Date("2026-10-01T00:00:00Z") },
  ];
  const snapshotLen = globalThis.__wrows.length;
  globalThis.__failCommit = true;
  const parsedRows = [
    { providerEventId: "NEW", homeTeam: "KC", awayTeam: "CIN", eventStart: new Date("2026-10-08T00:00:00Z"), seasonWeekLabel: "Week 5", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -140, available: true, lastUpdated: new Date() },
  ];
  globalThis.__weeklyFetch = async () => ({ events: [{ __rows: parsedRows }], usage: null, apiErrors: [], rateLimited: false, objectsReturned: 5, notice: null });
  globalThis.__weeklyParse = () => ({ rows: parsedRows, eventsParsed: 1, booksDetected: new Set(["draftkings"]), otherBooksSeen: {}, marketsDetected: new Set(["moneyline"]), rejectedByReason: {} });
  const res = await refreshWeeklyOdds(new Date("2029-10-07T13:00:00Z"));
  assert.equal(res.committed, false);
  assert.equal(getWeeklyDiagnostics().status, "error");
  assert.equal(globalThis.__wrows.length, snapshotLen); // rolled back
  assert.equal(globalThis.__wrows[0].providerEventId, "KEEP");
  globalThis.__failCommit = false;
});

// ── Budget admission (scheduled path) ────────────────────────────────────────
test("[budget-scheduled] a refresh is SKIPPED (no provider call) when the monthly ledger is exhausted", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics, monthKeyFor, budgetAdmits } = await refreshP;
  globalThis.__wrows = [
    { providerEventId: "KEEP", marketKey: "moneyline", side: "home", providerPlayerId: "", sportsbook: "draftkings", season: 2026, week: 3, weekType: "preseason", eventStart: null, homeTeam: "A", awayTeam: "B", marketClass: "game", category: "game", playerName: null, line: null, odds: -110, available: true, lastUpdated: new Date("2030-08-01T00:00:00Z"), fetchedAt: new Date("2030-08-01T00:00:00Z") },
  ];
  const now = new Date("2030-08-10T13:00:00Z");
  const mk = monthKeyFor(now);
  // Pre-seed the ledger at the budget so any estimate exceeds it.
  globalThis.__budget = { [mk]: { monthKey: mk, estimatedEntities: 1800, runCount: 4, lastUsageObserved: 1800 } };
  globalThis.__weeklyUsage = { tier: "amateur", monthlyEntitiesUsed: 1800, monthlyEntitiesMax: 2500 };
  // A tripwire: the provider must NOT be called at all.
  let called = false;
  globalThis.__weeklyFetch = async () => { called = true; return { events: [], usage: null, apiErrors: [], rateLimited: false, objectsReturned: 0, notice: null }; };
  assert.equal(budgetAdmits(1800, 450, 1800), false); // sanity: pure fn agrees
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.committed, false);
  assert.equal(called, false, "no provider call when budget exhausted");
  const d = getWeeklyDiagnostics();
  assert.equal(d.status, "budget_exhausted");
  assert.ok(d.budget.note && d.budget.note.includes("budget"));
  assert.equal(globalThis.__wrows.length, 1); // cached lines preserved
  delete globalThis.__weeklyUsage;
});

// ── Budget admission (admin manual path) ─────────────────────────────────────
test("[budget-admin] the same budget gate blocks the admin manual refresh", async () => {
  // Admin refresh routes through refreshWeeklyOdds (same guard), so exhaustion
  // must block it identically — no privileged bypass.
  const { refreshWeeklyOdds, getWeeklyDiagnostics, monthKeyFor } = await refreshP;
  globalThis.__wrows = [];
  const now = new Date("2030-09-10T13:00:00Z");
  const mk = monthKeyFor(now);
  globalThis.__budget = { [mk]: { monthKey: mk, estimatedEntities: 1800, runCount: 4, lastUsageObserved: null } };
  globalThis.__weeklyUsage = { tier: "amateur", monthlyEntitiesUsed: 1800, monthlyEntitiesMax: 2500 };
  let called = false;
  globalThis.__weeklyFetch = async () => { called = true; return { events: [], usage: null, apiErrors: [], rateLimited: false, objectsReturned: 0, notice: null }; };
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.committed, false);
  assert.equal(called, false);
  assert.equal(getWeeklyDiagnostics().status, "budget_exhausted");
  // Also verify the admin router delegates to this function (no bypass path).
  const adminSrc = readFileSync(path.join(__dirname, "..", "src", "routes", "adminWeeklyOdds.ts"), "utf8");
  assert.ok(/triggerWeeklyRefresh|refreshWeeklyOdds/.test(adminSrc), "admin refresh must delegate to the guarded refresh");
  delete globalThis.__weeklyUsage;
});

test("[budget-preflight-failure] unavailable account usage fails closed", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics } = await refreshP;
  globalThis.__weeklyUsage = "unavailable";
  let eventsCalled = false;
  globalThis.__weeklyFetch = async () => {
    eventsCalled = true;
    return {
      events: [],
      usage: null,
      apiErrors: [],
      rateLimited: false,
      objectsReturned: 0,
      notice: null,
    };
  };
  const now = new Date("2031-01-20T13:00:00Z");
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.status, "fetch_failed");
  assert.equal(eventsCalled, false);
  assert.match(getWeeklyDiagnostics().statusNote, /safely skipped/i);
  assert.ok(new Date(getWeeklyDiagnostics().nextEligibleAt).getTime() > now.getTime());
  delete globalThis.__weeklyUsage;
});

test("[budget-shared-key] current account usage blocks after season-long usage", async () => {
  const { refreshWeeklyOdds, monthKeyFor } = await refreshP;
  const now = new Date("2032-08-20T13:00:00Z");
  const mk = monthKeyFor(now);
  globalThis.__budget = {
    [mk]: {
      monthKey: mk,
      estimatedEntities: 500,
      runCount: 2,
      lastUsageObserved: 500,
    },
  };
  globalThis.__weeklyUsage = {
    tier: "amateur",
    monthlyEntitiesUsed: 1750,
    monthlyEntitiesMax: 2500,
  };
  let eventsCalled = false;
  globalThis.__weeklyFetch = async () => {
    eventsCalled = true;
    return {
      events: [],
      usage: null,
      apiErrors: [],
      rateLimited: false,
      objectsReturned: 0,
      notice: null,
    };
  };
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.status, "budget_exhausted");
  assert.equal(eventsCalled, false);
  assert.equal(globalThis.__budget[mk].lastUsageObserved, 1750);
  delete globalThis.__weeklyUsage;
});

// ── Budget admission (charging + admits again next month) ────────────────────
test("[budget-charge] an admitted run charges the ledger; a fresh month admits again", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics, monthKeyFor } = await refreshP;
  globalThis.__wrows = [];
  const now = new Date("2031-08-10T13:00:00Z");
  const mk = monthKeyFor(now);
  globalThis.__budget = {}; // empty ledger → admits
  const parsedRows = [
    { providerEventId: "E9", homeTeam: "KC", awayTeam: "CIN", eventStart: new Date("2031-08-21T00:00:00Z"), seasonWeekLabel: "Week 2", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -140, available: true, lastUpdated: new Date("2031-08-10T12:00:00Z") },
  ];
  globalThis.__weeklyFetch = async () => ({ events: [{ __rows: parsedRows }], usage: { tier: "amateur", monthlyEntitiesUsed: 500, monthlyEntitiesMax: 2500 }, apiErrors: [], rateLimited: false, objectsReturned: 380, notice: null });
  globalThis.__weeklyParse = () => ({ rows: parsedRows, eventsParsed: 1, booksDetected: new Set(["draftkings"]), otherBooksSeen: {}, marketsDetected: new Set(["moneyline"]), rejectedByReason: {} });
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.committed, true);
  const d = getWeeklyDiagnostics();
  assert.equal(d.budget.monthKey, mk);
  assert.ok(d.budget.estimatedEntitiesUsed >= 380, "ledger charged the run cost");
  assert.equal(d.budget.runCount, 1);
  assert.ok(globalThis.__budget[mk].estimatedEntities >= 380); // persisted
});

test("[budget-reconcile] authoritative usage supersedes stale fixed estimates", async () => {
  const {
    budgetAdmits,
    budgetUsageForAdmission,
    reconciledBudgetUsage,
  } = await weeklyP;
  const staleLedger = {
    monthKey: "2026-08",
    estimatedEntities: 1800,
    runCount: 4,
    lastUsageObserved: 1318,
  };
  const used = budgetUsageForAdmission(staleLedger);
  assert.equal(used, 1318);
  assert.equal(budgetAdmits(used, 450, 1800), true);
  assert.equal(
    budgetAdmits(1581, 100, 1800),
    true,
    "current shared usage still safely admits the enforced 100-event request cap",
  );
  assert.equal(reconciledBudgetUsage(staleLedger, 1420, 450), 1420);
  assert.equal(reconciledBudgetUsage(staleLedger, null, 450), 1768);
});

test("[scheduler-authority] weekly refresh is one-shot, not armed by the autoscale API", () => {
  const schedulerSrc = readFileSync(
    path.join(__dirname, "..", "src", "lib", "playerProps", "scheduler.ts"),
    "utf8",
  );
  const jobSrc = readFileSync(
    path.join(__dirname, "..", "src", "weeklyRefreshJob.ts"),
    "utf8",
  );
  assert.ok(!/function scheduleWeekly/.test(schedulerSrc));
  assert.ok(!/scheduleWeekly\(\)/.test(schedulerSrc));
  assert.match(jobSrc, /triggerWeeklyRefresh\("scheduled-deployment"\)/);
  assert.match(schedulerSrc, /pg_try_advisory_lock/);
});

// ── Window-constrained provider query ────────────────────────────────────────
test("[window] the provider call is constrained to the active + next week window", async () => {
  const { refreshWeeklyOdds } = await refreshP;
  globalThis.__wrows = [];
  globalThis.__budget = {};
  const now = new Date("2032-08-18T13:00:00Z");
  const parsedRows = [
    { providerEventId: "EW", homeTeam: "KC", awayTeam: "CIN", eventStart: new Date("2032-08-21T00:00:00Z"), seasonWeekLabel: "Week 2", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -140, available: true, lastUpdated: now },
  ];
  globalThis.__weeklyFetchArgs = undefined;
  globalThis.__weeklyFetch = async () => ({ events: [{ __rows: parsedRows }], usage: null, apiErrors: [], rateLimited: false, objectsReturned: 100, notice: null });
  globalThis.__weeklyParse = () => ({ rows: parsedRows, eventsParsed: 1, booksDetected: new Set(["draftkings"]), otherBooksSeen: {}, marketsDetected: new Set(["moneyline"]), rejectedByReason: {} });
  await refreshWeeklyOdds(now);
  const w = globalThis.__weeklyFetchArgs;
  assert.ok(w && w.startsAfter && w.startsBefore, "a fetch window was passed");
  // Lookback 2d / lookahead 16d around now (defaults).
  assert.equal(new Date(w.startsAfter).toISOString(), new Date(now.getTime() - 2 * 86400000).toISOString());
  assert.equal(new Date(w.startsBefore).toISOString(), new Date(now.getTime() + 16 * 86400000).toISOString());
  // The window brackets the active slate (Aug 21).
  assert.ok(new Date(w.startsAfter).getTime() < new Date("2032-08-21T00:00:00Z").getTime());
  assert.ok(new Date(w.startsBefore).getTime() > new Date("2032-08-21T00:00:00Z").getTime());
});

// ── Per-event-scoped cleanup preserves archived weeks + unfetched events ──────
test("[cleanup-scope] stale cleanup is per-event; archived weeks + page-omitted events survive", async () => {
  const { refreshWeeklyOdds } = await refreshP;
  const now = new Date("2033-08-18T13:00:00Z");
  globalThis.__budget = {};
  // Pre-existing rows:
  //  - ARCHIVE: a previous-week event (not in this run), old fetched_at → MUST survive.
  //  - OMITTED: an event that pagination missed this run (not in fetched set) → MUST survive.
  //  - REFRESHED-STALE: a row for the event we DO refresh, older fetched_at → should be cleaned.
  globalThis.__wrows = [
    { providerEventId: "ARCHIVE", marketKey: "moneyline", side: "home", providerPlayerId: "", sportsbook: "draftkings", season: 2026, week: 1, weekType: "preseason", eventStart: new Date("2033-08-10T00:00:00Z"), homeTeam: "A", awayTeam: "B", marketClass: "game", category: "game", playerName: null, line: null, odds: -110, available: true, lastUpdated: new Date("2033-08-05T00:00:00Z"), fetchedAt: new Date("2033-08-05T00:00:00Z") },
    { providerEventId: "OMITTED", marketKey: "moneyline", side: "home", providerPlayerId: "", sportsbook: "fanduel", season: 2026, week: 2, weekType: "preseason", eventStart: new Date("2033-08-21T00:00:00Z"), homeTeam: "C", awayTeam: "D", marketClass: "game", category: "game", playerName: null, line: null, odds: 120, available: true, lastUpdated: new Date("2033-08-17T00:00:00Z"), fetchedAt: new Date("2033-08-17T00:00:00Z") },
    { providerEventId: "REFRESHED", marketKey: "spread", side: "home", providerPlayerId: "", sportsbook: "betmgm", season: 2026, week: 2, weekType: "preseason", eventStart: new Date("2033-08-21T00:00:00Z"), homeTeam: "E", awayTeam: "F", marketClass: "game", category: "game", playerName: null, line: -3, odds: -110, available: true, lastUpdated: new Date("2033-08-10T00:00:00Z"), fetchedAt: new Date("2033-08-10T00:00:00Z") },
  ];
  // Cutoff the spy uses for the fetched_at<startedAt SQL guard.
  globalThis.__nowForDelete = now.toISOString();
  // This run only refreshes the REFRESHED event (a new market row).
  const parsedRows = [
    { providerEventId: "REFRESHED", homeTeam: "E", awayTeam: "F", eventStart: new Date("2033-08-21T00:00:00Z"), seasonWeekLabel: "Week 2", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -150, available: true, lastUpdated: now },
  ];
  globalThis.__weeklyFetch = async () => ({ events: [{ __rows: parsedRows }], usage: null, apiErrors: [], rateLimited: false, objectsReturned: 40, notice: null });
  globalThis.__weeklyParse = () => ({ rows: parsedRows, eventsParsed: 1, booksDetected: new Set(["draftkings"]), otherBooksSeen: {}, marketsDetected: new Set(["moneyline"]), rejectedByReason: {} });
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.committed, true);
  const ids = globalThis.__wrows.map((r) => r.providerEventId);
  assert.ok(ids.includes("ARCHIVE"), "archived previous-week event preserved");
  assert.ok(ids.includes("OMITTED"), "page-omitted event preserved");
  assert.ok(ids.includes("REFRESHED"), "refreshed event present");
  // The stale REFRESHED/spread row (older fetched_at, in-scope) was cleaned; the
  // freshly upserted REFRESHED/moneyline row remains.
  const refreshedRows = globalThis.__wrows.filter((r) => r.providerEventId === "REFRESHED");
  assert.ok(refreshedRows.some((r) => r.marketKey === "moneyline"));
  assert.ok(!refreshedRows.some((r) => r.marketKey === "spread"), "stale in-scope row cleaned");
  globalThis.__nowForDelete = undefined;
});

// ── Empty / partial successful response preserves prior rows (sanity floor) ───
test("[no-markets] a clean empty response preserves rows and reports no current markets", async () => {
  const { refreshWeeklyOdds, getWeeklyDiagnostics } = await refreshP;
  globalThis.__budget = {};
  globalThis.__nowForDelete = undefined;
  const priorRows = [
    { providerEventId: "PRIOR", marketKey: "moneyline", side: "home", providerPlayerId: "", sportsbook: "draftkings", season: 2026, week: 2, weekType: "preseason", eventStart: new Date("2034-08-21T00:00:00Z"), homeTeam: "A", awayTeam: "B", marketClass: "game", category: "game", playerName: null, line: null, odds: -110, available: true, lastUpdated: new Date("2034-08-17T00:00:00Z"), fetchedAt: new Date("2034-08-17T00:00:00Z") },
  ];
  globalThis.__wrows = priorRows.map((r) => ({ ...r }));
  const now = new Date("2034-08-18T13:00:00Z");
  // Provider returns cleanly (no apiError/429) but the parse yields ZERO events.
  globalThis.__weeklyFetch = async () => ({ events: [], usage: null, apiErrors: [], rateLimited: false, objectsReturned: 20, notice: null });
  globalThis.__weeklyParse = () => ({ rows: [], eventsParsed: 0, booksDetected: new Set(), otherBooksSeen: {}, marketsDetected: new Set(), rejectedByReason: {} });
  const res = await refreshWeeklyOdds(now);
  assert.equal(res.committed, false);
  assert.equal(getWeeklyDiagnostics().status, "no_markets");
  assert.match(getWeeklyDiagnostics().statusNote, /No current NFL markets/i);
  assert.equal(globalThis.__wrows.length, 1); // prior snapshot untouched
  assert.equal(globalThis.__wrows[0].providerEventId, "PRIOR");
});

// ── 19. Season/week separation (structural) ──────────────────────────────────
test("[19] weekly refresh only ever writes weekly_odds_lines", async () => {
  // The refresh source imports @workspace/db and must reference ONLY the
  // weekly table — never player_prop_lines — proving isolation at the source.
  const src = readFileSync(path.join(SRC, "weekly.ts"), "utf8");
  assert.ok(src.includes("weeklyOddsLinesTable"));
  assert.ok(!src.includes("playerPropLinesTable"), "weekly.ts must not touch season-long table");
  assert.ok(!src.includes("player_prop_lines"), "weekly.ts must not reference player_prop_lines");
});

// ── 20. API key server-side only ─────────────────────────────────────────────
test("[20] the SGO key is read server-side and never placed in a response", async () => {
  const src = readFileSync(path.join(SRC, "weeklyOddsProvider.ts"), "utf8");
  // The key is only read from process.env and sent as an X-Api-Key header.
  assert.ok(src.includes("process.env.SPORTSGAMEODDS_API_KEY"));
  // Public route + weekly builder never reference the secret.
  const routeSrc = readFileSync(path.join(__dirname, "..", "src", "routes", "weeklyOdds.ts"), "utf8");
  assert.ok(!routeSrc.includes("SPORTSGAMEODDS_API_KEY"));
  const weeklySrc = readFileSync(path.join(SRC, "weekly.ts"), "utf8");
  assert.ok(!weeklySrc.includes("SPORTSGAMEODDS_API_KEY"));
  // Board/props responses never carry a key field.
  const { buildBoard } = await weeklyP;
  const board = buildBoard([], null, "unavailable", null, "none");
  assert.ok(!JSON.stringify(board).toLowerCase().includes("apikey"));
});

// ── 21. No weekly data entering season-long projections ──────────────────────
test("[21] scope='weekly' rows and the weekly table are isolated from season-long", async () => {
  // initDb creates weekly_odds_lines with market_scope default 'weekly', and
  // the season-long reader queries player_prop_lines with scope='season'.
  const initSrc = readFileSync(path.join(__dirname, "..", "src", "lib", "initDb.ts"), "utf8");
  assert.ok(initSrc.includes("CREATE TABLE IF NOT EXISTS weekly_odds_lines"));
  assert.ok(initSrc.includes("market_scope TEXT NOT NULL DEFAULT 'weekly'"));
  const ppSrc = readFileSync(path.join(__dirname, "..", "src", "routes", "playerProps.ts"), "utf8");
  // The season-long route filters scope='season' and reads player_prop_lines,
  // so weekly_odds_lines can never enter it.
  assert.ok(ppSrc.includes('eq(playerPropLinesTable.scope, "season")'));
  assert.ok(!ppSrc.includes("weeklyOddsLinesTable"));
});

// ── Board contract shape ─────────────────────────────────────────────────────
test("[contract] board exposes the fixed books[] array with all four keys", async () => {
  const { buildBoard } = await weeklyP;
  const board = buildBoard([], null, "unavailable", null, "no games");
  assert.deepEqual(
    board.books.map((b) => b.key),
    ["betmgm", "draftkings", "bet365", "fanduel"],
  );
  for (const b of board.books) {
    assert.equal(b.available, false);
    assert.equal(b.marketCount, 0);
  }
  assert.equal(board.status, "unavailable");
  assert.equal(board.eventCount, 0);
});

// ── Milestone 4 — additive per-book lastUpdated (from fetched_at) ────────────
// The parlay builder is a PURE FRONTEND engine over already-fetched weekly data;
// the ONLY backend additions are (a) per-book `lastUpdated` on board + props book
// entries so a leg keeps a per-book timestamp, and (b) the SGO parlay-quote
// verdict (NOT supported — no endpoint added). These tests assert (a): the field
// is present, ISO, derived from fetched_at, and is purely additive.

test("[m4-board-lastUpdated] every board book entry carries an ISO lastUpdated from fetched_at", async () => {
  const { buildBoard } = await weeklyP;
  const fa = new Date("2026-10-07T11:30:00Z");
  const rows = [
    { providerEventId: "E", season: 2026, week: 5, weekType: "regular", eventStart: new Date("2026-10-08T00:00:00Z"), homeTeam: "KC", awayTeam: "CIN", marketKey: "moneyline", marketClass: "game", side: "home", category: "game", playerName: null, providerPlayerId: "", sportsbook: "draftkings", line: null, odds: -140, available: true, lastUpdated: new Date("2026-10-07T11:00:00Z"), fetchedAt: fa },
    { providerEventId: "E", season: 2026, week: 5, weekType: "regular", eventStart: new Date("2026-10-08T00:00:00Z"), homeTeam: "KC", awayTeam: "CIN", marketKey: "total", marketClass: "game", side: "over", category: "game", playerName: null, providerPlayerId: "", sportsbook: "fanduel", line: 47.5, odds: -108, available: true, lastUpdated: new Date("2026-10-07T11:00:00Z"), fetchedAt: fa },
  ];
  const active = { season: 2026, week: 5, weekType: "regular", weekLabel: "Week 5" };
  const board = buildBoard(rows, active, "live", null, null);
  const ml = board.events[0].markets.moneyline.sides[0].books[0];
  assert.equal(ml.lastUpdated, fa.toISOString()); // ISO string, from fetched_at
  assert.equal(ml.odds, -140); // pre-existing fields untouched
  assert.equal(ml.line, undefined); // moneyline still has no line (additive only)
  const tot = board.events[0].markets.total.sides[0].books[0];
  assert.equal(tot.lastUpdated, fa.toISOString());
  assert.equal(tot.line, 47.5);
  assert.equal(tot.odds, -108);
});

test("[m4-props-lastUpdated] every props book entry carries an ISO lastUpdated from fetched_at", async () => {
  const { buildEventProps } = await weeklyP;
  const fa = new Date("2026-10-07T09:15:00Z");
  const rows = [
    { providerEventId: "E1", season: 2026, week: 5, weekType: "regular", eventStart: new Date("2026-10-08T00:00:00Z"), homeTeam: "KC", awayTeam: "CIN", marketKey: "recYds", marketClass: "player_prop", side: "over", category: "receiving", playerName: "Ja'Marr Chase", providerPlayerId: "CHASE_1_NFL", sportsbook: "draftkings", line: 78.5, odds: -110, available: true, lastUpdated: new Date("2026-10-07T09:00:00Z"), fetchedAt: fa },
  ];
  const props = buildEventProps(rows, "E1", null);
  const bk = props.players[0].markets[0].sides[0].books[0];
  assert.equal(bk.lastUpdated, fa.toISOString());
  assert.equal(bk.book, "draftkings");
  assert.equal(bk.line, 78.5); // exact selection line preserved
  assert.equal(bk.odds, -110);
});

test("[m4-sgp-verdict] no parlay-quote route is exposed (SGO returns no combined/SGP price)", async () => {
  // SGO's public API surface is ONLY /v2/leagues, /v2/events (+ /v2/account/usage);
  // its own docs state it "does not return a single correlation-adjusted SGP
  // price" and that combined parlay pricing is computed client-side. Per the
  // spec's IF-NOT-supported branch we add NO endpoint. Guard: the weekly-odds
  // router source must never register a parlay-quote handler.
  const src = readFileSync(path.join(__dirname, "..", "src", "routes", "weeklyOdds.ts"), "utf8");
  assert.ok(!/parlay-quote/.test(src), "no parlay-quote route should exist");
  assert.ok(!/\.post\(/.test(src), "the read-only weekly-odds router registers no POST handler");
});
