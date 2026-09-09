import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const home = readFileSync(resolve(root, "src/pages/Home.tsx"), "utf8");
const bottomBar = readFileSync(
  resolve(root, "../draft-assistant/src/components/layout/BottomBar.tsx"),
  "utf8",
);
const predictorLayout = readFileSync(
  resolve(root, "../record-predictor/src/components/layout.tsx"),
  "utf8",
);

test("homepage presents sections and cards in the requested order", () => {
  assert.ok(home.indexOf('"live-season", "pre-season"') < home.indexOf("Pre-Season / Draft Season"));
  const labels = [
    "Trade Tool",
    "Waiver Wire Tool",
    "Season Record Predictor",
    "Vegas Value",
    "Best Ball Draft Assistant",
    "Redraft Draft Assistant",
  ];
  let previous = -1;
  for (const label of labels) {
    const position = home.indexOf(label);
    assert.notEqual(position, -1, `missing homepage label: ${label}`);
    assert.ok(position > previous, `${label} is out of order`);
    previous = position;
  }
  assert.doesNotMatch(home, /More tools on the way/);
});

test("in-development cards are status-only and have no href", () => {
  for (const name of ["Trade Tool", "Waiver Wire Tool"]) {
    const start = home.indexOf(`name: "${name}"`);
    const end = home.indexOf("\n  },", start);
    const card = home.slice(start, end);
    assert.doesNotMatch(card, /href:/);
    assert.match(card, /available: false/);
  }
  assert.match(home, /In Development/);
});

test("hero copy covers the full fantasy season", () => {
  assert.match(home, /fantasy season/);
  assert.match(home, /weekly moves, trades, and season-long planning/);
  assert.doesNotMatch(home, /every fantasy draft/);
});

test("public Patch Notes controls are absent from both layouts", () => {
  assert.doesNotMatch(bottomBar, /Patch Notes|PatchNotesButton|patchOpen/);
  assert.doesNotMatch(predictorLayout, /Patch Notes|PatchNotesButton/);
});