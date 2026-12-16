// localStorage-backed cache for platform datasets (ADP + projections) with
// fetch timestamps. Each platform+scoring combo is cached independently so a
// scoring-format change reuses whatever is fresh. Auto-refresh policy lives
// with the consumer (refresh if stale > STALE_AFTER_MS).
import type { PlatformDataset, PlatformId } from "@/lib/market/marketModels";
import type { ScoringOption } from "@/lib/scoring/league";

const KEY_PREFIX = "vegas-value.platform-dataset.v1:";

/** Datasets older than 24h are considered stale and eligible for refresh. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

function cacheKey(platform: PlatformId, scoring: ScoringOption): string {
  return `${KEY_PREFIX}${platform}:${scoring}`;
}

export function readCachedDataset(
  platform: PlatformId,
  scoring: ScoringOption,
): PlatformDataset | null {
  try {
    const raw = localStorage.getItem(cacheKey(platform, scoring));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlatformDataset;
    if (!parsed || !Array.isArray(parsed.adp)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedDataset(dataset: PlatformDataset): void {
  try {
    localStorage.setItem(
      cacheKey(dataset.platform, dataset.scoring),
      JSON.stringify(dataset),
    );
  } catch {
    /* quota / private mode — cache is best-effort */
  }
}

/** True when a dataset is missing or older than STALE_AFTER_MS. */
export function isStale(dataset: PlatformDataset | null): boolean {
  if (!dataset) return true;
  const t = Date.parse(dataset.lastUpdated);
  if (Number.isNaN(t)) return false; // "static" (Set the Edge) never goes stale
  return Date.now() - t > STALE_AFTER_MS;
}
