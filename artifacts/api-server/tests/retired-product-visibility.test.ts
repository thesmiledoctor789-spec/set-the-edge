// Retired products must be suppressed in admin API responses, not merely
// filtered in the admin UI. These tests cover the response-level predicates
// used by the analytics and feedback admin endpoints.
//   node --import tsx --test tests/retired-product-visibility.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { isRetiredProductValue } from "../src/routes/adminAnalytics";
import { isRetiredProductPage } from "../src/routes/feedback";

test("retired tool/source values are suppressed regardless of formatting", () => {
  for (const value of [
    "vegas-value",
    "vegas_value",
    "Vegas Value",
    "vegasvalue",
    "vegas-value-weekly",
  ]) {
    assert.equal(isRetiredProductValue(value), true, `expected ${value} to be retired`);
  }
});

test("active tools and unrelated sources stay visible", () => {
  for (const value of [
    "main-menu",
    "redraft",
    "draft-assistant",
    "record-predictor",
    "direct",
    "vegas-verdicts",
    "reddit-vegas",
  ]) {
    assert.equal(isRetiredProductValue(value), false, `expected ${value} to stay visible`);
  }
  assert.equal(isRetiredProductValue(null), false);
  assert.equal(isRetiredProductValue(undefined), false);
  assert.equal(isRetiredProductValue(42), false);
});

test("feedback rows from the retired entry are suppressed, including nested routes", () => {
  for (const page of [
    "/vegas-value/",
    "/vegas-value",
    "/vegas-value/weekly",
    "vegas-value/weekly",
    "https://example.com/vegas-value/weekly?tab=props",
    "https://example.com/VEGAS-VALUE/",
  ]) {
    assert.equal(isRetiredProductPage(page), true, `expected ${page} to be retired`);
  }
});

test("feedback rows from active products remain visible", () => {
  for (const page of [
    "/",
    "/leagues/lg_1/power-rankings",
    "/redraft/",
    "/best-ball/",
    "/record-predictor/vegas",
    "https://example.com/record-predictor/vegas",
  ]) {
    assert.equal(isRetiredProductPage(page), false, `expected ${page} to stay visible`);
  }
  assert.equal(isRetiredProductPage(null), false);
  assert.equal(isRetiredProductPage(""), false);
  assert.equal(isRetiredProductPage(undefined), false);
});
