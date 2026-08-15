// Market Data Layer models for Vegas Value. ADP and per-stat projections are
// INDEPENDENT datasets (a provider may supply one, both, or neither). The
// provider list is config-driven so Yahoo / Underdog / FFPC can be added
// later without touching the engines.
import type { PartialProjectionStats } from "@/lib/scoring/types";
import type { ScoringOption } from "@/lib/scoring/league";

/** Platforms whose ADP + projections Vegas Value can compare against. */
export type PlatformId = "sleeper" | "espn" | "draftiqu" | "yahoo";

export interface PlatformMeta {
  id: PlatformId;
  label: string;
  /** Whether a real data source exists. Yahoo currently has NONE. */
  available: boolean;
  /** Honest copy shown when a provider is unavailable. */
  unavailableNote?: string;
  /** True when data comes browser-direct (Sleeper/ESPN syncs). */
  liveSync: boolean;
}

/**
 * Config-driven provider registry. Extend this to add Underdog / FFPC.
 * Yahoo is intentionally `available: false` — no data source exists and we
 * do NOT fabricate Yahoo ADP.
 */
export const PLATFORMS: readonly PlatformMeta[] = [
  { id: "sleeper", label: "Sleeper", available: true, liveSync: true },
  { id: "espn", label: "ESPN", available: true, liveSync: true },
  {
    id: "draftiqu",
    label: "DraftIQu",
    available: true,
    liveSync: false,
  },
  {
    id: "yahoo",
    label: "Yahoo",
    available: false,
    liveSync: false,
    unavailableNote:
      "No Yahoo ADP data source is wired up yet — Yahoo comparisons are unavailable.",
  },
] as const;

export function platformMeta(id: PlatformId): PlatformMeta {
  const meta = PLATFORMS.find((p) => p.id === id);
  if (!meta) throw new Error(`Unknown platform: ${id}`);
  return meta;
}

/** A single player's ADP for a platform (already matched to playerKey). */
export interface AdpEntry {
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  adp: number;
}

/**
 * A single player's platform per-stat projection. Stats are PARTIAL: an absent
 * field means the platform genuinely does not provide that stat (not zero).
 */
export interface ProjectionEntry {
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  stats: PartialProjectionStats;
}

/** A cached platform dataset (ADP + projections) with a fetch timestamp. */
export interface PlatformDataset {
  platform: PlatformId;
  scoring: ScoringOption;
  /** ISO string of when this dataset was fetched. */
  lastUpdated: string;
  adp: AdpEntry[];
  projections: ProjectionEntry[];
}

/** Normalize a player name to the shared matching key form. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\.?$/g, "")
    .replace(/[^a-z]/g, "");
}

/** Stable player key: normalized-name|team|pos (matches the API contract). */
export function makePlayerKey(
  name: string,
  nflTeam: string,
  position: string,
): string {
  return `${normalizeName(name)}|${nflTeam.toUpperCase()}|${position.toUpperCase()}`;
}
