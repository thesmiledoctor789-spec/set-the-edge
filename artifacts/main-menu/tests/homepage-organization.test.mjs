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
  const labels = [
    "League IQ",
    "Power Rankings",
    "Matchups",
    "Trades",
    "Waivers",
    "Rosters",
    "League Overview",
    "Draft Tools",
    "Redraft Assistant",
    "Best Ball Assistant",
    "Analysis",
    "Season Record Predictor",
    "Get More From DraftIQu"
  ];
  let previous = -1;
  for (const label of labels) {
    const position = home.indexOf(label);
    assert.notEqual(position, -1, `missing homepage label: ${label}`);
    assert.ok(position > previous, `${label} is out of order`);
    previous = position;
  }
});

test("hero copy covers the full fantasy season", () => {
  assert.match(home, /entire season/);
  assert.match(home, /don't stop after the draft/);
});

test("public Patch Notes controls are absent from both layouts", () => {
  assert.doesNotMatch(bottomBar, /Patch Notes|PatchNotesButton|patchOpen/);
  assert.doesNotMatch(predictorLayout, /Patch Notes|PatchNotesButton/);
});