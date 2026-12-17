// UX-level tests for traded-pick setup: an unassigned receiving team is
// allowed while configuring ("I don't have my Round N pick") but blocks the
// draft from starting, and persistence round-trips the unassigned state.
import { describe, expect, it } from "vitest";
import {
  defaultDraftSetup,
  validateDraftSetup,
  type DraftSetup,
} from "./DraftSetupPanel";
import { leagueFormSchema, defaultLeague, type League } from "@/lib/league";

const league: League = leagueFormSchema.parse({
  ...defaultLeague,
  name: "UX",
  size: 8,
});

function setup(overrides: Partial<DraftSetup> = {}): DraftSetup {
  return { ...defaultDraftSetup(league), ...overrides };
}

describe("validateDraftSetup - unassigned receiving team", () => {
  it("missing-pick row without a receiving team blocks start with a helpful prompt", () => {
    const errors = validateDraftSetup(
      setup({ tradedPicks: [{ round: 4, fromSlot: 1, toSlot: null }] }),
      league,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/select which team now owns the round 4 pick/);
  });

  it("assigning the receiving team clears the error", () => {
    const errors = validateDraftSetup(
      setup({ tradedPicks: [{ round: 4, fromSlot: 1, toSlot: 3 }] }),
      league,
    );
    expect(errors).toHaveLength(0);
  });

  it("unassigned row still counts the pick as traded away for keepers", () => {
    // Keeper on the traded-away round must be rejected even before the
    // receiving team is chosen.
    const errors = validateDraftSetup(
      setup({
        tradedPicks: [{ round: 4, fromSlot: 1, toSlot: null }],
        keepers: [{ slot: 1, playerId: "p1", round: 4 }],
      }),
      league,
    );
    expect(errors.some((e) => /traded away/.test(e))).toBe(true);
  });

  it("duplicate source pick is caught regardless of unassigned receiver", () => {
    const errors = validateDraftSetup(
      setup({
        tradedPicks: [
          { round: 4, fromSlot: 1, toSlot: null },
          { round: 4, fromSlot: 1, toSlot: 2 },
        ],
      }),
      league,
    );
    expect(errors.some((e) => /already traded/.test(e))).toBe(true);
  });

  it("existing fully-specified configurations validate exactly as before", () => {
    const errors = validateDraftSetup(
      setup({
        tradedPicks: [
          { round: 2, fromSlot: 3, toSlot: 5 },
          { round: 4, fromSlot: 1, toSlot: 3 },
        ],
        keepers: [{ slot: 3, playerId: "p2", round: 4 }],
      }),
      league,
    );
    expect(errors).toHaveLength(0);
    expect(
      validateDraftSetup(
        setup({ tradedPicks: [{ round: 2, fromSlot: 3, toSlot: 3 }] }),
        league,
      )[0],
    ).toMatch(/cannot trade a pick to itself/);
  });
});

describe("persistence of unassigned rows", () => {
  it("save/reload round-trips both unassigned and assigned traded picks", async () => {
    const { saveLeague, getSavedLeague, deleteSavedLeague } = await import(
      "@/lib/league/leagueStore"
    );
    const id = saveLeague(league, {
      draftSetup: {
        teamNames: defaultDraftSetup(league).teamNames,
        userSlot: 1,
        keepers: [],
        tradedPicks: [
          { round: 4, fromSlot: 1, toSlot: null }, // still undecided
          { round: 2, fromSlot: 3, toSlot: 5 }, // fully specified (legacy shape)
        ],
      },
    });
    try {
      const restored = getSavedLeague(id)!.draftSetup!;
      expect(restored.tradedPicks).toEqual([
        { round: 4, fromSlot: 1, toSlot: null },
        { round: 2, fromSlot: 3, toSlot: 5 },
      ]);
    } finally {
      deleteSavedLeague(id);
    }
  });
});
