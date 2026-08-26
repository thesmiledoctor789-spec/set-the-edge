// Fetches the weekly sportsbook odds board from the api-server. ROOT-relative
// /api path + content-type JSON guard (same convention as useProps /
// useBookStatus — a BASE_URL-prefixed path hits this SPA's dev server and
// returns index.html). Polls modestly (default 90s) since the backend serves a
// cache; the API key stays server-side. Request-id guarded so a slow older
// response can never overwrite a newer one.
import { useCallback, useEffect, useRef, useState } from "react";
import type { WeeklyBoard } from "@/lib/weekly/weeklyModels";

export interface UseWeeklyBoardResult {
  data: WeeklyBoard | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

const DEFAULT_INTERVAL_MS = 90 * 1000;

export function useWeeklyBoard(
  enabled = true,
  intervalMs = DEFAULT_INTERVAL_MS,
): UseWeeklyBoardResult {
  const [data, setData] = useState<WeeklyBoard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const latestRequestRef = useRef(0);

  const refetch = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!enabled) return;
    const requestId = ++latestRequestRef.current;
    const controller = new AbortController();
    const isCurrent = () => latestRequestRef.current === requestId;

    (async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/weekly-odds/board", {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          throw new Error(`unexpected content-type: ${contentType}`);
        }
        const json = (await res.json()) as WeeklyBoard;
        if (isCurrent()) {
          setData(json);
          setError(null);
        }
      } catch (e) {
        if (controller.signal.aborted || !isCurrent()) return;
        setError(e instanceof Error ? e.message : "weekly board unavailable");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    })();

    return () => {
      latestRequestRef.current++;
      controller.abort();
    };
  }, [enabled, tick]);

  // Polling — only while enabled (the THIS WEEK tab is active).
  useEffect(() => {
    if (!enabled || !intervalMs || intervalMs <= 0) return;
    const id = setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => clearInterval(id);
  }, [enabled, intervalMs]);

  return { data, loading, error, refetch };
}
