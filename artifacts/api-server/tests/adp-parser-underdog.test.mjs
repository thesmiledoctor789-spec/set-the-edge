// Tests for the Underdog ADP normalizer. Run with:
//   pnpm --filter @workspace/api-server exec node --test tests/adp-parser-underdog.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeUnderdog } from "../scripts/parseAdpSource.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadFixture() {
  const text = await readFile(path.join(__dirname, "fixtures", "underdog-sample.json"), "utf-8");
  return JSON.parse(text);
}

test("normalizeUnderdog drops kickers, empty names, and non-numeric adps", async () => {
  const raw = await loadFixture();
  const out = normalizeUnderdog(raw);
  // 9 input rows, dropped: Coach Carter (K), empty-name row, Bad ADP row.
  assert.equal(out.length, 6);
  const positions = new Set(out.map(p => p.position));
  assert.ok(!positions.has("K"));
});

test("normalizeUnderdog preserves generational suffixes (Jr./III)", async () => {
  const raw = await loadFixture();
  const out = normalizeUnderdog(raw);
  const names = out.map(p => p.name);
  assert.ok(names.includes("James Cook III"), `expected "James Cook III" in ${names.join(", ")}`);
  assert.ok(names.includes("Marvin Harrison Jr."), `expected "Marvin Harrison Jr." in ${names.join(", ")}`);
});

test("normalizeUnderdog sorts by ADP and re-ranks densely from 1", async () => {
  const raw = await loadFixture();
  const out = normalizeUnderdog(raw);
  out.forEach((p, i) => assert.equal(p.rank, i + 1));
  // ADPs should be monotonically non-decreasing after sort.
  for (let i = 1; i < out.length; i++) {
    assert.ok(out[i].adp >= out[i - 1].adp, `adp out of order at index ${i}`);
  }
  // Chase has the lowest ADP (1.4) so should be rank 1.
  assert.equal(out[0].name, "Ja'Marr Chase");
  assert.equal(out[0].rank, 1);
});

test("normalizeUnderdog accepts adp as string or number", async () => {
  const raw = await loadFixture();
  const out = normalizeUnderdog(raw);
  const bijan = out.find(p => p.name === "Bijan Robinson");
  assert.equal(bijan.adp, 2.1);
  const chase = out.find(p => p.name === "Ja'Marr Chase");
  assert.equal(chase.adp, 1.4);
});

test("normalizeUnderdog handles both position and position_id fields", async () => {
  const raw = await loadFixture();
  const out = normalizeUnderdog(raw);
  const bijan = out.find(p => p.name === "Bijan Robinson");
  assert.equal(bijan.position, "RB");
  const chase = out.find(p => p.name === "Ja'Marr Chase");
  assert.equal(chase.position, "WR");
});

test("normalizeUnderdog prefers team_name, falls back to team_id, null if both missing", async () => {
  const raw = await loadFixture();
  const out = normalizeUnderdog(raw);
  const bijan = out.find(p => p.name === "Bijan Robinson");
  assert.equal(bijan.team, "ATL");           // team_name
  const cook = out.find(p => p.name === "James Cook III");
  assert.equal(cook.team, "BUF");            // team_id fallback
  const darnold = out.find(p => p.name === "Sam Darnold");
  assert.equal(darnold.team, null);          // neither field set
});

test("normalizeUnderdog accepts a bare array (community-mirror shape)", () => {
  const out = normalizeUnderdog([
    { first_name: "A", last_name: "Back", position_id: "RB", team_id: "BUF", adp: 1 },
    { first_name: "B", last_name: "Receiver", position_id: "WR", team_id: "CIN", adp: 2 },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].name, "A Back");
});

test("normalizeUnderdog accepts the appearances envelope", () => {
  const out = normalizeUnderdog({
    appearances: [
      { adp: "3.5", player: { first_name: "Wrapped", last_name: "Player", position_id: "TE", team_id: "KC" } },
      { adp: 1.2, player: { first_name: "Top", last_name: "Pick", position_id: "WR", team_id: "CIN" } },
    ],
  });
  assert.equal(out.length, 2);
  assert.equal(out[0].name, "Top Pick");
  assert.equal(out[0].rank, 1);
  assert.equal(out[1].name, "Wrapped Player");
});

test("normalizeUnderdog throws on missing array", () => {
  assert.throws(() => normalizeUnderdog({ totally: "wrong shape" }));
  assert.throws(() => normalizeUnderdog(null));
});

test("normalizeUnderdog respects limit option", async () => {
  const raw = await loadFixture();
  const out = normalizeUnderdog(raw, { limit: 3 });
  assert.equal(out.length, 3);
});
