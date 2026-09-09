// Unit tests for the season win-odds parser. Run with:
//   node --test tests/win-odds-parser.test.mjs
// (compiled on the fly via the dist build's source; we import the TS via a
// lightweight re-implementation check against the built dist bundle is not
// practical, so we test through esbuild-registered TS.)

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Bundle refresh.ts (stubbing DB + logger deps) so we can test parseEvents.
async function loadParser() {
  const outdir = mkdtempSync(path.join(tmpdir(), "winodds-test-"));
  const outfile = path.join(outdir, "refresh.mjs");
  await build({
    entryPoints: [path.join(__dirname, "..", "src", "lib", "winOdds", "refresh.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    external: [],
    plugins: [
      {
        name: "stub-deps",
        setup(b) {
          b.onResolve({ filter: /@workspace\/db/ }, () => ({
            path: "db-stub",
            namespace: "stub",
          }));
          b.onResolve({ filter: /logger/ }, (args) =>
            args.importer ? { path: "logger-stub", namespace: "stub" } : undefined,
          );
          b.onResolve({ filter: /oddsApiClient/ }, () => ({
            path: "client-stub",
            namespace: "stub",
          }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "db-stub")
              return { contents: "export const db={};export const seasonWinOddsTable={};", loader: "js" };
            if (args.path === "logger-stub")
              return { contents: "export const logger={info(){},warn(){},error(){}};", loader: "js" };
            return {
              contents:
                "export async function discoverWinTotalsSportKey(){return null}export async function fetchWinTotalOdds(){return []}",
              loader: "js",
            };
          });
        },
      },
    ],
  });
  return import(outfile);
}

const parserPromise = loadParser();

test("parses per-team events with Over/Under outcomes", async () => {
  const { parseEvents } = await parserPromise;
  const rows = parseEvents([
    {
      id: "e1",
      sport_key: "x",
      commence_time: "2026-09-01T00:00:00Z",
      home_team: "Kansas City Chiefs",
      away_team: null,
      bookmakers: [
        {
          key: "draftkings",
          title: "DraftKings",
          last_update: "2026-07-26T05:00:00Z",
          markets: [
            {
              key: "totals",
              last_update: "2026-07-26T05:00:00Z",
              outcomes: [
                { name: "Over", price: -110, point: 11.5 },
                { name: "Under", price: -110, point: 11.5 },
              ],
            },
          ],
        },
        {
          key: "somebook_we_dont_track",
          title: "Other",
          last_update: "2026-07-26T05:00:00Z",
          markets: [
            {
              key: "totals",
              last_update: "2026-07-26T05:00:00Z",
              outcomes: [{ name: "Over", price: -120, point: 11.5 }],
            },
          ],
        },
      ],
    },
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    { team: rows[0].team, sportsbook: rows[0].sportsbook, line: rows[0].line, overOdds: rows[0].overOdds, underOdds: rows[0].underOdds },
    { team: "Kansas City Chiefs", sportsbook: "DraftKings", line: 11.5, overOdds: -110, underOdds: -110 },
  );
  assert.equal(rows[0].lastUpdated.toISOString(), "2026-07-26T05:00:00.000Z");
});

test("parses single-event shape with team in outcome description", async () => {
  const { parseEvents } = await parserPromise;
  const rows = parseEvents([
    {
      id: "e2",
      sport_key: "x",
      commence_time: "2026-09-01T00:00:00Z",
      home_team: null,
      away_team: null,
      bookmakers: [
        {
          key: "draftkings",
          title: "DraftKings",
          last_update: "2026-07-26T05:00:00Z",
          markets: [
            {
              key: "outrights",
              last_update: "2026-07-26T05:00:00Z",
              outcomes: [
                { name: "Over", description: "Buffalo Bills", price: 105, point: 10.5 },
                { name: "Under", description: "Buffalo Bills", price: -125, point: 10.5 },
                { name: "Over", description: "New York Jets", price: -110, point: 5.5 },
              ],
            },
          ],
        },
      ],
    },
  ]);
  assert.equal(rows.length, 2);
  const bills = rows.find((r) => r.team === "Buffalo Bills");
  assert.deepEqual(
    { line: bills.line, overOdds: bills.overOdds, underOdds: bills.underOdds, sportsbook: bills.sportsbook },
    { line: 10.5, overOdds: 105, underOdds: -125, sportsbook: "DraftKings" },
  );
  const jets = rows.find((r) => r.team === "New York Jets");
  assert.equal(jets.underOdds, null);
});

test("parses 'Team Name Over' style outcome names", async () => {
  const { parseEvents } = await parserPromise;
  const rows = parseEvents([
    {
      id: "e3",
      sport_key: "x",
      commence_time: "2026-09-01T00:00:00Z",
      home_team: null,
      away_team: null,
      bookmakers: [
        {
          key: "betmgm",
          title: "BetMGM",
          last_update: "2026-07-26T05:00:00Z",
          markets: [
            {
              key: "outrights",
              last_update: "2026-07-26T05:00:00Z",
              outcomes: [
                { name: "Dallas Cowboys Over 8.5", price: -115, point: 8.5 },
                { name: "Dallas Cowboys Under 8.5", price: -105, point: 8.5 },
              ],
            },
          ],
        },
      ],
    },
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    { team: rows[0].team, line: rows[0].line, overOdds: rows[0].overOdds, underOdds: rows[0].underOdds },
    { team: "Dallas Cowboys", line: 8.5, overOdds: -115, underOdds: -105 },
  );
});

test("ignores outcomes without a point and unknown shapes", async () => {
  const { parseEvents } = await parserPromise;
  const rows = parseEvents([
    {
      id: "e4",
      sport_key: "x",
      commence_time: "2026-09-01T00:00:00Z",
      home_team: null,
      away_team: null,
      bookmakers: [
        {
          key: "draftkings",
          title: "DraftKings",
          last_update: "2026-07-26T05:00:00Z",
          markets: [
            {
              key: "outrights",
              last_update: "2026-07-26T05:00:00Z",
              outcomes: [{ name: "Kansas City Chiefs", price: 600 }],
            },
          ],
        },
      ],
    },
  ]);
  assert.equal(rows.length, 0);
});
