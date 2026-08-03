// Market Data Layer v1.0 — provider registry + dataset storage.
//
// Datasets are stored per (kind, provider, format) — ADP and projections
// NEVER share a record. DraftIQu Default datasets are built in (synthesized
// from the curated player pool + the mock projection engine) and always
// available for every format; platform datasets exist only after an admin
// CSV import, persisted in localStorage.
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import type {
  AdpDataset,
  LeagueFormat,
  MarketDataset,
  MarketDatasetKind,
  MarketDatasetMeta,
  MarketProviderId,
  MarketProviderMeta,
  ProjectionDataset,
} from "./marketModels";
import { LEAGUE_FORMATS } from "./marketModels";

export const MARKET_DATA_VERSION = "1.0.0";

export const MARKET_PROVIDERS: MarketProviderMeta[] = [
  { id: "draftiqu", label: "DraftIQu Default", builtIn: true },
  { id: "sleeper", label: "Sleeper", builtIn: false },
  { id: "espn", label: "ESPN", builtIn: false },
  { id: "yahoo", label: "Yahoo", builtIn: false },
  // Future: Underdog, FFPC — new entries here plug in without engine changes.
];

export function providerLabel(id: MarketProviderId): string {
  return MARKET_PROVIDERS.find((p) => p.id === id)?.label ?? id;
}

// ── Storage ────────────────────────────────────────────────────────────────────

const STORAGE_KEY = "draftiqu.marketData.v1";

type StoredDatasets = Record<string, MarketDataset>;

function datasetKey(
  kind: MarketDatasetKind,
  providerId: MarketProviderId,
  format: LeagueFormat,
): string {
  return `${kind}:${providerId}:${format}`;
}

/** A stored record is kept only if it is structurally valid — malformed
 *  entries must never crash the resolver. */
function isValidDataset(d: unknown): d is MarketDataset {
  if (!d || typeof d !== "object") return false;
  const ds = d as MarketDataset;
  if (ds.kind !== "adp" && ds.kind !== "projections") return false;
  if (typeof ds.providerId !== "string" || typeof ds.format !== "string")
    return false;
  if (typeof ds.lastUpdated !== "string" || !Array.isArray(ds.entries))
    return false;
  return ds.entries.every((e) => {
    if (!e || typeof e !== "object" || typeof e.playerId !== "string")
      return false;
    if (ds.kind === "adp")
      return typeof (e as { adp?: unknown }).adp === "number";
    const stats = (e as { stats?: unknown }).stats;
    return !!stats && typeof stats === "object";
  });
}

function readStore(): StoredDatasets {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as StoredDatasets) : {};
    if (!parsed || typeof parsed !== "object") return {};
    const clean: StoredDatasets = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (isValidDataset(value)) clean[key] = value;
    }
    return clean;
  } catch {
    return {};
  }
}

function writeStore(store: StoredDatasets): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

// ── Built-in DraftIQu Default datasets ─────────────────────────────────────────

const BUILT_IN_UPDATED = "built-in";

function builtInAdp(format: LeagueFormat): AdpDataset {
  return {
    kind: "adp",
    providerId: "draftiqu",
    format,
    lastUpdated: BUILT_IN_UPDATED,
    entries: MOCK_PLAYERS.map((p) => ({
      playerId: p.playerId,
      name: p.name,
      adp: p.adp,
    })),
  };
}

function builtInProjections(format: LeagueFormat): ProjectionDataset {
  return {
    kind: "projections",
    providerId: "draftiqu",
    format,
    lastUpdated: BUILT_IN_UPDATED,
    entries: MOCK_PLAYERS.map((p) => ({
      playerId: p.playerId,
      name: p.name,
      stats: p.defaultProjection.stats,
    })),
  };
}

// ── Registry API ───────────────────────────────────────────────────────────────

export function getAdpDataset(
  providerId: MarketProviderId,
  format: LeagueFormat,
): AdpDataset | null {
  if (providerId === "draftiqu") return builtInAdp(format);
  const stored = readStore()[datasetKey("adp", providerId, format)];
  return stored && stored.kind === "adp" && stored.entries.length > 0
    ? stored
    : null;
}

export function getProjectionDataset(
  providerId: MarketProviderId,
  format: LeagueFormat,
): ProjectionDataset | null {
  if (providerId === "draftiqu") return builtInProjections(format);
  const stored = readStore()[datasetKey("projections", providerId, format)];
  return stored && stored.kind === "projections" && stored.entries.length > 0
    ? stored
    : null;
}

export function hasDataset(
  kind: MarketDatasetKind,
  providerId: MarketProviderId,
  format: LeagueFormat,
): boolean {
  return kind === "adp"
    ? getAdpDataset(providerId, format) !== null
    : getProjectionDataset(providerId, format) !== null;
}

/** Replace (or create) a dataset — admin import path. */
export function saveDataset(dataset: MarketDataset): void {
  if (dataset.providerId === "draftiqu") {
    throw new Error("DraftIQu Default datasets are built in and read-only.");
  }
  const store = readStore();
  store[datasetKey(dataset.kind, dataset.providerId, dataset.format)] =
    dataset;
  writeStore(store);
}

export function deleteDataset(
  kind: MarketDatasetKind,
  providerId: MarketProviderId,
  format: LeagueFormat,
): void {
  const store = readStore();
  delete store[datasetKey(kind, providerId, format)];
  writeStore(store);
}

export function datasetMeta(dataset: MarketDataset): MarketDatasetMeta {
  return {
    kind: dataset.kind,
    providerId: dataset.providerId,
    providerLabel: providerLabel(dataset.providerId),
    format: dataset.format,
    playerCount: dataset.entries.length,
    lastUpdated: dataset.lastUpdated,
    builtIn: dataset.providerId === "draftiqu",
  };
}

/** Every dataset that currently exists (built-ins + imports), for the
 *  admin table and the source pickers. */
export function listDatasets(): MarketDatasetMeta[] {
  const metas: MarketDatasetMeta[] = [];
  for (const format of LEAGUE_FORMATS) {
    metas.push(datasetMeta(builtInAdp(format)));
    metas.push(datasetMeta(builtInProjections(format)));
  }
  for (const stored of Object.values(readStore())) {
    if (stored.entries.length > 0) metas.push(datasetMeta(stored));
  }
  return metas;
}
