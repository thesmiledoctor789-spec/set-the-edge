// Lightweight Node-native test for the ADP parser. Run with:
//   pnpm --filter @workspace/api-server exec node --test tests/adp-parser.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeFantasyCalc, computeMovers } from "../scripts/parseAdpSource.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadFixture() {
  const text = await readFile(path.join(__dirname, "fixtures", "fantasycalc-sample.json"), "utf-8");
  return JSON.parse(text);
}

test("normalizeFantasyCalc drops non-skill positions and empty names", async () => {
  const raw = await loadFixture();
  const out = normalizeFantasyCalc(raw);
  // Of 8 input rows, we should keep: Bijan, Chase, Gibbs, Bowers, Allen, Darnold = 6.
  // Coach Carter (K) and the empty-name row are filtered.
  assert.equal(out.length, 6);
  assert.deepEqual(out.map(p => p.name), [
    "Bijan Robinson", "Ja'Marr Chase", "Jahmyr Gibbs", "Brock Bowers", "Josh Allen", "Sam Darnold",
  ]);
});

test("normalizeFantasyCalc re-ranks densely from 1", async () => {
  const raw = await loadFixture();
  const out = normalizeFantasyCalc(raw);
  out.forEach((p, i) => assert.equal(p.rank, i + 1));
});

test("normalizeFantasyCalc falls back to rank when maybeAdp is missing", async () => {
  const raw = await loadFixture();
  const out = normalizeFantasyCalc(raw);
  const bowers = out.find(p => p.name === "Brock Bowers");
  assert.ok(bowers);
  // Bowers had maybeAdp: null, so adp should equal his (dense) rank of 4.
  assert.equal(bowers.adp, 4);
  const chase = out.find(p => p.name === "Ja'Marr Chase");
  assert.equal(chase.adp, 2.8);
});

test("normalizeFantasyCalc preserves null team", async () => {
  const raw = await loadFixture();
  const out = normalizeFantasyCalc(raw);
  const darnold = out.find(p => p.name === "Sam Darnold");
  assert.equal(darnold.team, null);
});

test("normalizeFantasyCalc throws on non-array input", () => {
  assert.throws(() => normalizeFantasyCalc({ not: "an array" }));
});

test("computeMovers flags ≥threshold moves and new/dropped players", () => {
  const previous = [
    { name: "A", position: "RB", rank: 1 },
    { name: "B", position: "WR", rank: 2 },
    { name: "C", position: "WR", rank: 3 },
    { name: "D", position: "TE", rank: 10 },
  ];
  const current = [
    { name: "A", position: "RB", rank: 1 },     // unchanged
    { name: "B", position: "WR", rank: 8 },     // dropped 6 picks
    { name: "E", position: "QB", rank: 4 },     // new
    { name: "D", position: "TE", rank: 11 },    // 1-pick move, below threshold
  ];
  const movers = computeMovers(previous, current, { threshold: 5 });
  const byName = Object.fromEntries(movers.map(m => [m.name, m]));
  assert.equal(byName.A, undefined, "A unchanged should not be a mover");
  assert.equal(byName.D, undefined, "D 1-pick move should not be a mover");
  assert.equal(byName.B.kind, "down");
  assert.equal(byName.B.from, 2);
  assert.equal(byName.B.to, 8);
  assert.equal(byName.E.kind, "new");
  assert.equal(byName.C.kind, "dropped");
});
