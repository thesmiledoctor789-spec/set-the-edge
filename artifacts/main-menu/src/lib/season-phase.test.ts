import { describe, expect, it } from "vitest";
import { draftToolsCopy, seasonPhase } from "./season-phase";

describe("seasonPhase", () => {
  it("treats summer through early September as draft season", () => {
    expect(seasonPhase(new Date(2026, 5, 1))).toBe("DRAFT_SEASON");
    expect(seasonPhase(new Date(2026, 7, 20))).toBe("DRAFT_SEASON");
    expect(seasonPhase(new Date(2026, 8, 7))).toBe("DRAFT_SEASON");
  });

  it("treats mid-September through early January as in season", () => {
    expect(seasonPhase(new Date(2026, 8, 8))).toBe("IN_SEASON");
    expect(seasonPhase(new Date(2026, 10, 16))).toBe("IN_SEASON");
    expect(seasonPhase(new Date(2027, 0, 7))).toBe("IN_SEASON");
  });

  it("treats the rest of the year as offseason", () => {
    expect(seasonPhase(new Date(2027, 0, 8))).toBe("OFFSEASON");
    expect(seasonPhase(new Date(2027, 3, 15))).toBe("OFFSEASON");
  });

  it("only uses pre-draft messaging during draft season", () => {
    expect(draftToolsCopy("DRAFT_SEASON").blurb).toMatch(/before the season even begins/);
    expect(draftToolsCopy("IN_SEASON").tag).toBe("Mock drafts open");
    expect(draftToolsCopy("OFFSEASON").tag).toBe("Offseason prep");
  });
});
