// Fetches sportsbook availability status from the api-server. Uses the same
// ROOT-relative /api path + content-type JSON guard as useProps (a
// BASE_URL-prefixed path hits this SPA's dev server and returns index.html).
// INFORMATIONAL only — never feeds projections/rankings/ADP.
//
// Auto-updates: fetches on mount, refetches on an interval (default 5 min), and
// exposes refetch() so a manual Refresh lights up the strip. When live season
// markets start arriving from the daily job, the strip updates on its own with
// no code change.
import { useCallback, useEffect, useRef, useState } from "react";
import type { PropsStatusResponse } from "@/lib/props/statusModels";

export interface UseBookStatusResult {
  data: PropsStatusResponse | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

export function useBookStatus(intervalMs = DEFAULT_INTERVAL_MS): UseBookStatusResult {
  const [data, setData] = useState<PropsStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Bumped to force a refetch (mount, interval tick, manual Refresh).
  const [tick, setTick] = useState(0);
  // Monotonic request id. Each effect run claims the next id; only the newest
  // request is allowed to commit state, so a slower older in-flight response
  // can never overwrite a newer one (stale strip fix).
  const latestRequestRef = useRef(0);

  const refetch = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const requestId = ++latestRequestRef.current;
    const controller = new AbortController();
    const isCurrent = () => latestRequestRef.current === requestId;

    (async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/player-props/status", {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          throw new Error(`unexpected content-type: ${contentType}`);
        }
        const json = (await res.json()) as PropsStatusResponse;
        if (isCurrent()) {
          setData(json);
          setError(null);
        }
      } catch (e) {
        // Ignore aborts (superseded request) — never touch state for them.
        if (controller.signal.aborted || !isCurrent()) return;
        // Status feed unavailable — surface the error; the component then
        // treats the absence as a workbook-fallback (no live books) rather
        // than implying live data.
        setError(e instanceof Error ? e.message : "status feed unavailable");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    })();

    return () => {
      // Bump the counter so this request can no longer commit, and abort its
      // in-flight fetch.
      latestRequestRef.current++;
      controller.abort();
    };
  }, [tick]);

  // Periodic auto-refetch.
  useEffect(() => {
    if (!intervalMs || intervalMs <= 0) return;
    const id = setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return { data, loading, error, refetch };
}
