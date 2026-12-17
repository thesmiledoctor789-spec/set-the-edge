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
const powerRankings = readFileSync(
  resolve(root, "src/components/league/LeaguePowerRankingsTab.tsx"),
  "utf8",
);
const trades = readFileSync(
  resolve(root, "src/components/league/LeagueTradesTab.tsx"),
  "utf8",
);
const waivers = readFileSync(
  resolve(root, "src/components/league/LeagueWaiversTab.tsx"),
  "utf8",
);
const leagueUi = readFileSync(
  resolve(root, "src/components/league/LeagueUi.tsx"),
  "utf8",
);

test("homepage presents sections and cards in the requested order", () => {
  const labels = [
    "League Hub",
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
    "Take Set the Edge Further"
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

test("homepage distinguishes free League Hub from planned Premium capabilities", () => {
  assert.match(home, /basic league rankings, available free/);
  assert.match(home, /free trade history/);
  assert.match(home, /free waiver and free-agent history/);
  assert.match(home, /Advanced Power Rankings/);
  assert.match(home, /historical analytics/);
  assert.match(home, /advanced trade and waiver analysis/);
  assert.match(home, /expanded league analytics/);
  assert.match(home, /They are not available yet/);
});

test("League Hub cards label unavailable analysis and preserve free basics", () => {
  assert.match(powerRankings, /Advanced Power Rankings - Coming Soon/);
  assert.match(powerRankings, /These rankings stay free/);
  assert.match(trades, /Advanced Trade Analysis - Coming Soon/);
  assert.match(trades, /Everything on this page stays free/);
  assert.match(waivers, /Advanced Waiver Analysis - Coming Soon/);
  assert.match(waivers, /Everything on this page stays free/);

  // The shared teaser hides itself from members who already have Premium.
  assert.match(leagueUi, /isPremium \|\| isFounder/);
  for (const source of [powerRankings, trades, waivers]) {
    assert.match(source, /<PremiumAside /);
    assert.doesNotMatch(source, /Beta|Vegas/);
  }
});

test("public Patch Notes controls are absent from both layouts", () => {
  assert.doesNotMatch(bottomBar, /Patch Notes|PatchNotesButton|patchOpen/);
  assert.doesNotMatch(predictorLayout, /Patch Notes|PatchNotesButton/);
});