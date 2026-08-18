// Lazily fetches player props for one weekly event. Only fires when eventId is
// non-null (i.e. the game is expanded). ROOT-relative /api path + content-type
// JSON guard; request-id guarded against races.
import { useEffect, useRef, useState } from "react";
import type { EventProps } from "@/lib/weekly/weeklyModels";

export interface UseEventPropsResult {
  data: EventProps | null;
  loading: boolean;
  error: string | null;
}

export function useEventProps(eventId: string | null): UseEventPropsResult {
  const [data, setData] = useState<EventProps | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestRequestRef = useRef(0);

  useEffect(() => {
    if (!eventId) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    const requestId = ++latestRequestRef.current;
    const controller = new AbortController();
    const isCurrent = () => latestRequestRef.current === requestId;

    (async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/weekly-odds/events/${encodeURIComponent(eventId)}/props`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          throw new Error(`unexpected content-type: ${contentType}`);
        }
        const json = (await res.json()) as EventProps;
        if (isCurrent()) {
          setData(json);
          setError(null);
        }
      } catch (e) {
        if (controller.signal.aborted || !isCurrent()) return;
        setError(e instanceof Error ? e.message : "props unavailable");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    })();

    return () => {
      latestRequestRef.current++;
      controller.abort();
    };
  }, [eventId]);

  return { data, loading, error };
}
