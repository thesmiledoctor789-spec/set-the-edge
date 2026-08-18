// Fetches the Top-10 sportsbook discrepancies for the current weekly board.
// LAZY: only fires while `enabled` is true (the Top Discrepancies panel is
// expanded). Refetches whenever the filters change and polls on the same modest
// cadence as the board (default 90s) while expanded. ROOT-relative /api path +
// content-type JSON guard (same convention as useWeeklyBoard) so a
// BASE_URL-prefixed path can't accidentally hit the SPA dev server. Request-id
// guarded against races; filters are applied SERVER-SIDE via query params so the
// Top 10 is per-filter. Missing endpoint / errors surface honestly — never fake
// data.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildDiscrepancyQuery,
  DEFAULT_DISCREPANCY_LIMIT,
  type DiscrepancyFilters,
  type DiscrepancyResponse,
} from "@/lib/weekly/discrepancyModels";

export interface UseDiscrepanciesResult {
  data: DiscrepancyResponse | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

const DEFAULT_INTERVAL_MS = 90 * 1000;

export function useDiscrepancies(
  enabled: boolean,
  filters: DiscrepancyFilters,
  limit = DEFAULT_DISCREPANCY_LIMIT,
  intervalMs = DEFAULT_INTERVAL_MS,
): UseDiscrepanciesResult {
  const [data, setData] = useState<DiscrepancyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const latestRequestRef = useRef(0);

  const refetch = useCallback(() => setTick((t) => t + 1), []);

  const query = buildDiscrepancyQuery(filters, limit);

  useEffect(() => {
    if (!enabled) return;
    const requestId = ++latestRequestRef.current;
    const controller = new AbortController();
    const isCurrent = () => latestRequestRef.current === requestId;

    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/weekly-odds/discrepancies?${query}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          throw new Error(`unexpected content-type: ${contentType}`);
        }
        const json = (await res.json()) as DiscrepancyResponse;
        if (isCurrent()) {
          setData(json);
          setError(null);
        }
      } catch (e) {
        if (controller.signal.aborted || !isCurrent()) return;
        setError(e instanceof Error ? e.message : "discrepancies unavailable");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    })();

    return () => {
      latestRequestRef.current++;
      controller.abort();
    };
  }, [enabled, query, tick]);

  // Polling — only while expanded (enabled).
  useEffect(() => {
    if (!enabled || !intervalMs || intervalMs <= 0) return;
    const id = setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => clearInterval(id);
  }, [enabled, intervalMs]);

  return { data, loading, error, refetch };
}
