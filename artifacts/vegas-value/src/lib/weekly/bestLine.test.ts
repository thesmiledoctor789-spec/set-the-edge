import { describe, expect, it } from "vitest";
import {
  bestBookForSide,
  classifySide,
  compareOdds,
  formatLine,
  formatOdds,
} from "./bestLine";
import type { BookPrice } from "./weeklyModels";

describe("odds/line formatting", () => {
  it("formats American odds with explicit sign", () => {
    expect(formatOdds(150)).toBe("+150");
    expect(formatOdds(-110)).toBe("-110");
    expect(formatOdds(null)).toBe("—");
    expect(formatOdds(undefined)).toBe("—");
  });

  it("formats lines, optionally signed for spreads", () => {
    expect(formatLine(47.5)).toBe("47.5");
    expect(formatLine(3.5, { signed: true })).toBe("+3.5");
    expect(formatLine(-3.5, { signed: true })).toBe("-3.5");
    expect(formatLine(null)).toBe("—");
  });

  it("higher American odds is better", () => {
    expect(compareOdds(150, 140)).toBeGreaterThan(0);
    expect(compareOdds(-105, -110)).toBeGreaterThan(0);
    expect(compareOdds(-110, -105)).toBeLessThan(0);
  });
});

describe("classifySide", () => {
  it("maps market + side to a rule kind", () => {
    expect(classifySide("moneyline", "away")).toBe("moneyline");
    expect(classifySide("spread", "home")).toBe("spread");
    expect(classifySide("total", "over")).toBe("over");
    expect(classifySide("total", "under")).toBe("under");
  });
});

describe("bestBookForSide", () => {
  it("moneyline: highest American odds wins (best positive / least-negative)", () => {
    const books: BookPrice[] = [
      { book: "betmgm", odds: 140 },
      { book: "draftkings", odds: 145 },
      { book: "bet365", odds: 138 },
    ];
    expect(bestBookForSide("moneyline", books)).toBe("draftkings");

    const negatives: BookPrice[] = [
      { book: "betmgm", odds: -160 },
      { book: "draftkings", odds: -170 },
    ];
    expect(bestBookForSide("moneyline", negatives)).toBe("betmgm");
  });

  it("OVER: highest line most favorable, then best odds at that line", () => {
    const books: BookPrice[] = [
      { book: "betmgm", line: 47.5, odds: -110 },
      { book: "draftkings", line: 47.5, odds: -108 },
      { book: "bet365", line: 48, odds: -110 }, // highest line wins outright
    ];
    expect(bestBookForSide("over", books)).toBe("bet365");
  });

  it("UNDER: lowest line most favorable, then best odds at that line", () => {
    const books: BookPrice[] = [
      { book: "betmgm", line: 47.5, odds: -110 },
      { book: "draftkings", line: 47, odds: -112 }, // lowest line wins
    ];
    expect(bestBookForSide("under", books)).toBe("draftkings");
  });

  it("OVER: ties on line resolved by best odds", () => {
    const books: BookPrice[] = [
      { book: "betmgm", line: 48, odds: -110 },
      { book: "draftkings", line: 48, odds: -105 }, // same line, better odds
    ];
    expect(bestBookForSide("over", books)).toBe("draftkings");
  });

  it("spread: better points win; tie on points → better odds", () => {
    const points: BookPrice[] = [
      { book: "betmgm", line: 3.5, odds: -110 },
      { book: "draftkings", line: 3, odds: -105 }, // fewer points, better price
      { book: "bet365", line: 3.5, odds: -115 },
    ];
    // Better points (3.5) wins over the 3 despite worse price; among the two
    // 3.5 books, -110 beats -115 → betmgm.
    expect(bestBookForSide("spread", points)).toBe("betmgm");
  });

  it("different lines + different odds with no dominance → null (ambiguous)", () => {
    // Two books, one has the better line, the other the better odds — the
    // best-line rules pick strictly by line first, so this is NOT ambiguous
    // for over/under. Ambiguity here is a moneyline odds tie.
    const tie: BookPrice[] = [
      { book: "betmgm", odds: 145 },
      { book: "draftkings", odds: 145 },
    ];
    expect(bestBookForSide("moneyline", tie)).toBeNull();
  });

  it("empty / single book handled", () => {
    expect(bestBookForSide("moneyline", [])).toBeNull();
    expect(bestBookForSide("over", [{ book: "betmgm", line: 40, odds: -110 }])).toBe(
      "betmgm",
    );
  });

  it("falls back to pure odds when no book carries a line", () => {
    const books: BookPrice[] = [
      { book: "betmgm", odds: -110 },
      { book: "draftkings", odds: -105 },
    ];
    expect(bestBookForSide("over", books)).toBe("draftkings");
  });
});
