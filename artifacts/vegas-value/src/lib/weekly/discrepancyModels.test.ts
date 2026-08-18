import { describe, expect, it } from "vitest";
import {
  buildDiscrepancyQuery,
  DEFAULT_DISCREPANCY_FILTERS,
  hasDiscrepancies,
  navTargetFor,
} from "./discrepancyModels";
import {
  CHASE_ITEM,
  DISCREPANCY_RESPONSE,
  EMPTY_DISCREPANCY_RESPONSE,
  KC_ML_ITEM,
} from "./discrepancyFixture";

describe("buildDiscrepancyQuery (server-side filtering)", () => {
  it("defaults to all/all/all + limit 10", () => {
    const q = buildDiscrepancyQuery(DEFAULT_DISCREPANCY_FILTERS);
    const params = new URLSearchParams(q);
    expect(params.get("category")).toBe("all");
    expect(params.get("type")).toBe("all");
    expect(params.get("book")).toBe("all");
    expect(params.get("limit")).toBe("10");
  });

  it("encodes each active filter into the query string", () => {
    const q = buildDiscrepancyQuery(
      { category: "receiving", type: "line", book: "fanduel" },
      25,
    );
    const params = new URLSearchParams(q);
    expect(params.get("category")).toBe("receiving");
    expect(params.get("type")).toBe("line");
    expect(params.get("book")).toBe("fanduel");
    expect(params.get("limit")).toBe("25");
  });
});

describe("hasDiscrepancies", () => {
  it("is false for null / empty items and true when items exist", () => {
    expect(hasDiscrepancies(null)).toBe(false);
    expect(hasDiscrepancies(EMPTY_DISCREPANCY_RESPONSE)).toBe(false);
    expect(hasDiscrepancies(DISCREPANCY_RESPONSE)).toBe(true);
  });
});

describe("navTargetFor", () => {
  it("maps a player-prop item to a player_prop nav target with playerName", () => {
    const t = navTargetFor(CHASE_ITEM);
    expect(t.eventId).toBe("evt-cin-kc");
    expect(t.marketClass).toBe("player_prop");
    expect(t.marketKey).toBe("player_receiving_yards");
    expect(t.playerName).toBe("Ja'Marr Chase");
  });

  it("maps a game item to a game nav target with null player", () => {
    const t = navTargetFor(KC_ML_ITEM);
    expect(t.marketClass).toBe("game");
    expect(t.marketKey).toBe("moneyline");
    expect(t.playerName).toBeNull();
  });
});
