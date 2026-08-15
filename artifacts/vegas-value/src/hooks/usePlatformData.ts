// Manages platform datasets (ADP + projections) for the selected scoring
// format. DraftIQu is static (built from the base pool). Sleeper + ESPN are
// fetched browser-direct, cached in localStorage with a timestamp, and
// auto-refreshed if stale (>24h). A manual refresh button re-syncs on demand.
// Yahoo has NO data source — it never syncs.
import { useCallback, useEffect, useState } from "react";
import type { PlatformDataset, PlatformId } from "@/lib/market/marketModels";
import type { ScoringOption } from "@/lib/scoring/league";
import { buildDraftIQuDataset } from "@/lib/market/playerPool";
import { syncSleeperMarketData } from "@/lib/market/sleeperMarketData";
import { syncEspnMarketData } from "@/lib/market/espnMarketData";
import {
  isStale,
  readCachedDataset,
  writeCachedDataset,
} from "@/lib/market/datasetCache";

type SyncFn = (scoring: ScoringOption) => Promise<PlatformDataset>;

const SYNCERS: Partial<Record<PlatformId, SyncFn>> = {
  sleeper: (s) => syncSleeperMarketData(s),
  espn: (s) => syncEspnMarketData(s),
};

export interface UsePlatformDataResult {
  datasets: Partial<Record<PlatformId, PlatformDataset>>;
  syncing: Partial<Record<PlatformId, boolean>>;
  errors: Partial<Record<PlatformId, string>>;
  refresh: (platform: PlatformId) => void;
  refreshAll: () => void;
}

export function usePlatformData(scoring: ScoringOption): UsePlatformDataResult {
  const [datasets, setDatasets] = useState<
    Partial<Record<PlatformId, PlatformDataset>>
  >({});
  const [syncing, setSyncing] = useState<Partial<Record<PlatformId, boolean>>>(
    {},
  );
  const [errors, setErrors] = useState<Partial<Record<PlatformId, string>>>({});

  const sync = useCallback(
    async (platform: PlatformId, force: boolean) => {
      const syncer = SYNCERS[platform];
      if (!syncer) return;
      const cached = readCachedDataset(platform, scoring);
      if (!force && cached && !isStale(cached)) {
        setDatasets((d) => ({ ...d, [platform]: cached }));
        return;
      }
      setSyncing((s) => ({ ...s, [platform]: true }));
      setErrors((e) => ({ ...e, [platform]: undefined as unknown as string }));
      try {
        const fresh = await syncer(scoring);
        writeCachedDataset(fresh);
        setDatasets((d) => ({ ...d, [platform]: fresh }));
      } catch (err) {
        // Keep any cached copy so the UI still has data; surface the error.
        if (cached) setDatasets((d) => ({ ...d, [platform]: cached }));
        setErrors((e) => ({
          ...e,
          [platform]: err instanceof Error ? err.message : "sync failed",
        }));
      } finally {
        setSyncing((s) => ({ ...s, [platform]: false }));
      }
    },
    [scoring],
  );

  // DraftIQu is always available (static). Sleeper/ESPN sync (cache-first).
  useEffect(() => {
    setDatasets((d) => ({ ...d, draftiqu: buildDraftIQuDataset(scoring) }));
    void sync("sleeper", false);
    void sync("espn", false);
  }, [scoring, sync]);

  const refresh = useCallback(
    (platform: PlatformId) => void sync(platform, true),
    [sync],
  );
  const refreshAll = useCallback(() => {
    void sync("sleeper", true);
    void sync("espn", true);
  }, [sync]);

  return { datasets, syncing, errors, refresh, refreshAll };
}
