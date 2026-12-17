import { describe, expect, it } from "vitest";
import { tradeGraphicHeight, tradeGraphicWinner } from "@/components/league/trade-graphic";

const side = (total: number | null, players = 1) => ({ teamName: "T", players: Array.from({ length: players }, () => ({ name: "P", position: "RB", value: 1 })), extras: [], total });

describe("trade graphic", () => {
  it("names the side that got more value, and calls close trades even", () => {
    expect(tradeGraphicWinner([side(1000), side(700)])).toEqual({ index: 0, even: false });
    expect(tradeGraphicWinner([side(700), side(1000)])).toEqual({ index: 1, even: false });
    expect(tradeGraphicWinner([side(1000), side(950)])).toEqual({ index: null, even: true });
    expect(tradeGraphicWinner([side(1000), side(null)])).toBeNull();
    expect(tradeGraphicWinner([side(1), side(1), side(1)])).toBeNull();
  });
  it("is taller with the grade and with more players", () => {
    const base = { leagueName: "L", when: "Week 1", sides: [side(1), side(1)], valueLabel: "" };
    expect(tradeGraphicHeight({ ...base, grade: true })).toBeGreaterThan(tradeGraphicHeight({ ...base, grade: false }));
    expect(tradeGraphicHeight({ ...base, grade: false, sides: [side(1, 4), side(1)] })).toBeGreaterThan(tradeGraphicHeight({ ...base, grade: false }));
  });
});
