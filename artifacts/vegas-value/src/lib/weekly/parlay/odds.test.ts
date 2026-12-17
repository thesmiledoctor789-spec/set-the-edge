import { describe, expect, it } from "vitest";
import {
  americanToDecimal,
  compareAmerican,
  decimalToAmerican,
  formatAmerican,
} from "./odds";

describe("americanToDecimal (spec item 6)", () => {
  it("converts positive odds", () => {
    expect(americanToDecimal(150)).toBeCloseTo(2.5, 10);
    expect(americanToDecimal(100)).toBeCloseTo(2.0, 10);
    expect(americanToDecimal(625)).toBeCloseTo(7.25, 10);
  });
  it("converts negative odds", () => {
    expect(americanToDecimal(-110)).toBeCloseTo(1.9090909090909, 10);
    expect(americanToDecimal(-200)).toBeCloseTo(1.5, 10);
  });
  it("returns NaN for 0 / invalid", () => {
    expect(Number.isNaN(americanToDecimal(0))).toBe(true);
    expect(Number.isNaN(americanToDecimal(NaN))).toBe(true);
  });
});

describe("decimalToAmerican (spec item 7)", () => {
  it("converts decimals >= 2 to positive American", () => {
    expect(decimalToAmerican(2.5)).toBe(150);
    expect(decimalToAmerican(2.0)).toBe(100);
  });
  it("converts decimals < 2 to negative American", () => {
    expect(decimalToAmerican(1.9090909090909)).toBe(-110);
    expect(decimalToAmerican(1.5)).toBe(-200);
  });
  it("returns NaN for decimal <= 1", () => {
    expect(Number.isNaN(decimalToAmerican(1))).toBe(true);
    expect(Number.isNaN(decimalToAmerican(0.5))).toBe(true);
  });
});

describe("american↔decimal round-trip (no unnecessary rounding drift)", () => {
  for (const a of [-350, -200, -120, -110, -105, 100, 110, 125, 300, 625]) {
    it(`round-trips ${a}`, () => {
      expect(decimalToAmerican(americanToDecimal(a))).toBe(a);
    });
  }
});

describe("compareAmerican (spec items 8, 9)", () => {
  it("positive odds: higher is better", () => {
    expect(compareAmerican(125, 110)).toBeGreaterThan(0);
    expect(compareAmerican(110, 125)).toBeLessThan(0);
  });
  it("negative odds: less negative is better", () => {
    expect(compareAmerican(-105, -115)).toBeGreaterThan(0);
    expect(compareAmerican(-110, -120)).toBeGreaterThan(0);
  });
  it("mixed: a positive price beats any negative price", () => {
    expect(compareAmerican(105, -105)).toBeGreaterThan(0);
  });
  it("equal prices tie", () => {
    expect(compareAmerican(-110, -110)).toBe(0);
  });
});

describe("formatAmerican", () => {
  it("adds an explicit sign and dashes for null/NaN", () => {
    expect(formatAmerican(150)).toBe("+150");
    expect(formatAmerican(-110)).toBe("-110");
    expect(formatAmerican(null)).toBe("-");
    expect(formatAmerican(NaN)).toBe("-");
  });
});
