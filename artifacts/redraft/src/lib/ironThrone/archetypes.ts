// Iron Throne — 13 opponent draft archetypes.
// Each archetype modifies how a CPU team scores candidates during the draft.
// All archetypes must produce legal, realistic rosters.
//
// Fix #3: assignArchetypesForSlot() maps the 13 archetypes to the 13 opponent
// slots (excluding JOE), so each archetype appears exactly once regardless of
// JOE's slot.

import type { OpponentArchetype, ArchetypeWeights } from "./types";
import { OPPONENT_ARCHETYPES, IRON_THRONE_TEAMS } from "./types";

// ── Archetype definitions ─────────────────────────────────────────────────────

/**
 * Returns archetype weights for a given archetype name.
 * positionBias: ADDED to effective ADP score per position (negative = prefer earlier).
 * randomnessMult: multiplier on the normal ADP window noise.
 * reachTolerance: picks within this many ADP positions beyond consensus.
 */
export function getArchetypeWeights(archetype: OpponentArchetype): ArchetypeWeights {
  switch (archetype) {
    case "ADP Fundamentalist":
      return {
        positionBias: {},
        randomnessMult: 0.3,
        reachTolerance: 3,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "RB Heavy":
      return {
        positionBias: { RB: -12, WR: 8, QB: 6, TE: 6, K: 0, DST: 0 },
        randomnessMult: 0.8,
        reachTolerance: 8,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "WR Heavy":
      return {
        positionBias: { WR: -12, RB: 8, QB: 6, TE: 4, K: 0, DST: 0 },
        randomnessMult: 0.8,
        reachTolerance: 8,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "Elite Player Chaser":
      // Strongly prefers top-ADP players regardless of position
      return {
        positionBias: {},
        randomnessMult: 0.2,
        reachTolerance: 2,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "Zero RB":
      // Avoids RBs in early rounds; heavy WR/TE early
      return {
        positionBias: { WR: -8, TE: -6, RB: 16, QB: -4, K: 0, DST: 0 },
        randomnessMult: 0.6,
        reachTolerance: 10,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "Robust RB":
      // Even stronger RB emphasis than RB Heavy — 2 RBs in rounds 1-3
      return {
        positionBias: { RB: -20, WR: 10, QB: 8, TE: 8, K: 0, DST: 0 },
        randomnessMult: 0.7,
        reachTolerance: 12,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "Elite TE":
      // Targets top TEs in rounds 1-3
      return {
        positionBias: { TE: -25, WR: 4, RB: 4, QB: 0, K: 0, DST: 0 },
        randomnessMult: 0.5,
        reachTolerance: 15,
        qbAggression: false,
        eliteTe: true,
        valueDraft: false,
      };

    case "QB Aggressor":
      // Drafts QB in round 2-4 regardless of ADP
      return {
        positionBias: { QB: -30, WR: 2, RB: 2, TE: 2, K: 0, DST: 0 },
        randomnessMult: 0.6,
        reachTolerance: 20,
        qbAggression: true,
        eliteTe: false,
        valueDraft: false,
      };

    case "Value Drafter":
      // Uses projections over ADP; picks by best available projection
      return {
        positionBias: {},
        randomnessMult: 0.4,
        reachTolerance: 30,
        qbAggression: false,
        eliteTe: false,
        valueDraft: true,
      };

    case "ADP With Randomness":
      // Follows ADP but with high noise
      return {
        positionBias: {},
        randomnessMult: 2.5,
        reachTolerance: 20,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "Upside Chaser":
      // Prefers boom/bust players (high ADP variance); modeled as WR/RB upside
      return {
        positionBias: { WR: -6, RB: -4, QB: 4, TE: 4, K: 5, DST: 5 },
        randomnessMult: 2.0,
        reachTolerance: 15,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "Veteran Conservative":
      // Prefers established, high-ADP veterans; low randomness
      return {
        positionBias: { RB: -3, WR: -3, QB: -2, TE: -2, K: -1, DST: -1 },
        randomnessMult: 0.4,
        reachTolerance: 5,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    case "High-Variance Chaos":
      // Maximally random; ignores ADP structure almost entirely
      return {
        positionBias: {},
        randomnessMult: 5.0,
        reachTolerance: 40,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };

    default: {
      const _exhaustive: never = archetype;
      void _exhaustive;
      return {
        positionBias: {},
        randomnessMult: 1.0,
        reachTolerance: 6,
        qbAggression: false,
        eliteTe: false,
        valueDraft: false,
      };
    }
  }
}

/**
 * Fix #3: assign archetypes to the 14 team slots for a given JOE slot.
 *
 * Returns an array of length 14 where index = team index (0-based).
 * JOE's index gets `null` (caller ignores it for pick logic).
 * Each of the 13 archetypes appears exactly once across the 13 opponent slots,
 * regardless of which slot JOE occupies.
 *
 * Mapping: iterate the 14 team indices; skip JOE's index; assign archetypes
 * in order to the remaining 13 positions.
 */
export function assignArchetypesForSlot(joeSlot: number): Array<OpponentArchetype | null> {
  const joeIdx = joeSlot - 1; // 0-based
  const result: Array<OpponentArchetype | null> = new Array(IRON_THRONE_TEAMS).fill(null);
  let archetypeIdx = 0;
  for (let teamIdx = 0; teamIdx < IRON_THRONE_TEAMS; teamIdx++) {
    if (teamIdx === joeIdx) continue;
    result[teamIdx] = OPPONENT_ARCHETYPES[archetypeIdx % OPPONENT_ARCHETYPES.length];
    archetypeIdx++;
  }
  return result;
}

/**
 * Legacy: returns all 13 archetypes in order (used when JOE slot is irrelevant,
 * e.g. sensitivity scenarios where slot is fixed externally).
 */
export function assignArchetypes(): OpponentArchetype[] {
  return [...OPPONENT_ARCHETYPES];
}
