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
