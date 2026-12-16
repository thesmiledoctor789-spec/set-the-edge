// Market Data Layer v1.0 — shared model types.
//
// ADP and projections are INDEPENDENT datasets. A provider may supply one,
// both, or neither for a given league format, and the resolver resolves
// each independently — a user can legitimately draft with Sleeper ADP and
// Set the Edge projections. Coupling them into a single "provider bundle"
// would have to be untangled the moment sources are mixed.
import type { ProjectionStats } from "@/lib/projections/types";

// ── Providers ──────────────────────────────────────────────────────────────────

/** Known market data providers. Future: "underdog", "ffpc". */
export const MARKET_PROVIDER_IDS = [
  "draftiqu",
  "sleeper",
  "espn",
  "yahoo",
] as const;

export type MarketProviderId = "draftiqu" | "sleeper" | "espn" | "yahoo";

export interface MarketProviderMeta {
  id: MarketProviderId;
  label: string;
  /** Built-in providers always have data; others depend on admin imports. */
  builtIn: boolean;
}

// ── League formats ─────────────────────────────────────────────────────────────

export const LEAGUE_FORMATS = [
  "Standard",
  "Half PPR",
  "Full PPR",
  "Superflex",
] as const;
export type LeagueFormat = (typeof LEAGUE_FORMATS)[number];

// ── Datasets (independent!) ────────────────────────────────────────────────────

export interface AdpEntry {
  playerId: string;
  name: string;
  adp: number;
}

export interface ProjectionEntry {
  playerId: string;
  name: string;
  stats: ProjectionStats;
}

interface DatasetBase {
  providerId: MarketProviderId;
  format: LeagueFormat;
  /** ISO timestamp of the last admin import ("built-in" datasets use the
   *  app build; see marketRegistry). */
  lastUpdated: string;
}

export interface AdpDataset extends DatasetBase {
  kind: "adp";
  entries: AdpEntry[];
}

export interface ProjectionDataset extends DatasetBase {
  kind: "projections";
  entries: ProjectionEntry[];
}

export type MarketDataset = AdpDataset | ProjectionDataset;
export type MarketDatasetKind = MarketDataset["kind"];

/** Lightweight descriptor for admin tables and resolution transparency. */
export interface MarketDatasetMeta {
  kind: MarketDatasetKind;
  providerId: MarketProviderId;
  providerLabel: string;
  format: LeagueFormat;
  playerCount: number;
  lastUpdated: string;
  builtIn: boolean;
}

// ── Resolution ─────────────────────────────────────────────────────────────────

/** The user's manual market selection — each source chosen INDEPENDENTLY.
 *  null = "let the resolver decide" (linked league, then default). */
export interface MarketSelection {
  adpProviderId: MarketProviderId | null;
  projectionProviderId: MarketProviderId | null;
  format: LeagueFormat | null;
}

export const defaultMarketSelection: MarketSelection = {
  adpProviderId: null,
  projectionProviderId: null,
  format: null,
};

export interface MarketResolutionContext {
  /** Platform of a linked league, when one exists (rule 1). */
  linkedPlatform?: MarketProviderId | null;
  /** Manual selection (rule 2). */
  selection?: Partial<MarketSelection> | null;
  /** Format fallback when neither a linked league nor a manual format
   *  selection provides one. */
  format: LeagueFormat;
}

/** Fully resolved market data. Engines consume this without knowing where
 *  either dataset originated. */
export interface ResolvedMarketData {
  adp: AdpDataset;
  projections: ProjectionDataset;
  adpSource: MarketDatasetMeta;
  projectionSource: MarketDatasetMeta;
}
