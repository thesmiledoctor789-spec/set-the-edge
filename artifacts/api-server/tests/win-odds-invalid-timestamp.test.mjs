// Parser must never emit an Invalid Date when the provider sends a
// malformed or missing last_update. Run with:
//   node --test tests/win-odds-invalid-timestamp.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadParser() {
  const outdir = mkdtempSync(path.join(tmpdir(), "winodds-ts-test-"));
  const outfile = path.join(outdir, "refresh.mjs");
  await build({
    entryPoints: [path.join(__dirname, "..", "src", "lib", "winOdds", "refresh.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    plugins: [
      {
        name: "stub-deps",
        setup(b) {
          b.onResolve({ filter: /@workspace\/db/ }, () => ({ path: "db-stub", namespace: "stub" }));
          b.onResolve({ filter: /logger/ }, (args) =>
            args.importer ? { path: "logger-stub", namespace: "stub" } : undefined,
          );
          b.onResolve({ filter: /oddsApiClient/ }, () => ({ path: "client-stub", namespace: "stub" }));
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

test("invalid/missing last_update falls back to a valid Date", async () => {
  const { parseEvents } = await loadParser();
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
          last_update: "not-a-date",
          markets: [
            {
              key: "totals",
              last_update: "",
              outcomes: [
                { name: "Over", price: -110, point: 11.5 },
                { name: "Under", price: -110, point: 11.5 },
              ],
            },
          ],
        },
      ],
    },
  ]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].lastUpdated instanceof Date);
  assert.ok(!Number.isNaN(rows[0].lastUpdated.getTime()), "lastUpdated must be a valid Date");
});
