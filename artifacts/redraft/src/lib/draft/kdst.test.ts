// K/DST roster support: schema back-compat, roster math, and simulation
// completing a draft with one K + one D/ST placeholder per team (no dupes).
import { describe, expect, it } from "vitest";
import { leagueFormSchema, defaultLeague, type League } from "@/lib/league";
import {
  createDraft,
  draftPlaceholder,
  draftPlayer,
} from "@/lib/draft/engine";
import { rosterSpotsPerTeam, type Draft, type PlayerSeed } from "@/lib/draft/models";
import { simulateNextPick } from "@/lib/simulation/simulationEngine";
import {
  chooseKdstPlaceholder,
  takenKdstNames,
} from "@/lib/simulation/kdstSimulation";
import { isKdstPosition } from "@/lib/draft/kdstSeed";

function makePool(count: number): PlayerSeed[] {
  const positions = ["QB", "RB", "WR", "TE"] as const;
  return Array.from({ length: count }, (_, i) => ({
    playerId: `p${i + 1}`,
    name: `Player ${i + 1}`,
    position: positions[i % positions.length],
    nflTeam: "FA",
    adp: i + 1,
    byeWeek: 0,
    defaultProjection: { source: "test", stats: {} as never },
  })) as PlayerSeed[];
}

describe("K/DST roster math", () => {
  it("rosterSpotsPerTeam includes kSlots and defSlots", () => {
    const base = leagueFormSchema.parse({
      ...defaultLeague,
      name: "Base",
      benchSpots: 5,
    });
    const withKdst: League = { ...base, kSlots: 1, defSlots: 1 };
    expect(rosterSpotsPerTeam(withKdst)).toBe(rosterSpotsPerTeam(base) + 2);
  });
});

describe("old saved leagues without K/DST fields", () => {
  it("parses missing kSlots/defSlots to 0", () => {
    // Simulate an old localStorage league object lacking the new fields.
    const legacy: Record<string, unknown> = { ...defaultLeague, name: "Old" };
    delete legacy.kSlots;
    delete legacy.defSlots;
    const parsed = leagueFormSchema.parse(legacy);
    expect(parsed.kSlots).toBe(0);
    expect(parsed.defSlots).toBe(0);
  });

  it("catches malformed kSlots/defSlots to 0", () => {
    const parsed = leagueFormSchema.parse({
      ...defaultLeague,
      name: "Bad",
      kSlots: "oops" as unknown as number,
      defSlots: null as unknown as number,
    });
    expect(parsed.kSlots).toBe(0);
    expect(parsed.defSlots).toBe(0);
  });
});

describe("simulated draft with K/DST slots", () => {
  it("every team ends with exactly one K and one DST placeholder, no dupes", () => {
    const league = leagueFormSchema.parse({
      ...defaultLeague,
      name: "K/DST League",
      size: 8,
      // Small roster so the draft is quick: 1QB/1RB/1WR/1TE/0FLEX/1K/1DST, no bench.
      qbSlots: 1,
      rbSlots: 1,
      wrSlots: 1,
      teSlots: 1,
      flexSlots: 0,
      kSlots: 1,
      defSlots: 1,
      superflex: false,
      benchSpots: 0,
    });
    const spots = rosterSpotsPerTeam(league);
    expect(spots).toBe(6);

    // Deterministic RNG for the K/DST tail decision.
    let seed = 1;
    const rng = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };

    let draft: Draft = createDraft(league, makePool(400));
    let guard = 0;
    while (!draft.draftComplete && guard < spots * league.size + 10) {
      guard += 1;
      const kdst = chooseKdstPlaceholder(draft, { rng });
      if (kdst) {
        draft = draftPlaceholder(draft, kdst);
        continue;
      }
      const { playerId } = simulateNextPick(draft, { rng });
      draft = draftPlayer(draft, playerId);
    }

    expect(draft.draftComplete).toBe(true);

    // Each team should have exactly one K and one D/ST.
    for (const team of draft.teams) {
      const ks = team.roster.filter((p) => p.position.toUpperCase() === "K");
      const dsts = team.roster.filter((p) => p.position.toUpperCase() === "DST");
      expect(ks).toHaveLength(1);
      expect(dsts).toHaveLength(1);
      expect(team.roster).toHaveLength(spots);
    }

    // No two teams drafted the same K/DST seed name.
    const kdstNames = draft.draftHistory
      .filter((pick) => isKdstPosition(pick.player.position))
      .map((pick) => pick.player.name);
    expect(kdstNames).toHaveLength(league.size * 2);
    expect(new Set(kdstNames).size).toBe(kdstNames.length);

    // takenKdstNames matches the placeholder history.
    expect(takenKdstNames(draft).size).toBe(kdstNames.length);
  });
});
