// Fetches sportsbook player props from the api-server. Uses a BASE_URL-prefixed
// path (matching record-predictor's convention) so the shared proxy routes it.
// While the live feed is being built, a 404/failure falls back to the local
// seed fixture so the UI stays functional and HONESTLY badges sample data.
import { useEffect, useState } from "react";
import type { PlayerPropsResponse } from "@/lib/props/propsModels";
import { FIXTURE_RESPONSE } from "@/lib/props/propsFixture";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export interface UsePropsResult {
  data: PlayerPropsResponse | null;
  loading: boolean;
  /** True when we fell back to the local seed fixture. */
  usingFixture: boolean;
  error: string | null;
}

export function useProps(season = 2026): UsePropsResult {
  const [data, setData] = useState<PlayerPropsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [usingFixture, setUsingFixture] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`${basePath}/api/player-props?season=${season}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as PlayerPropsResponse;
        if (!cancelled) {
          setData(json);
          setUsingFixture(false);
          setError(null);
        }
      } catch (e) {
        // Live feed unavailable — fall back to the seed fixture.
        if (!cancelled) {
          setData(FIXTURE_RESPONSE);
          setUsingFixture(true);
          setError(e instanceof Error ? e.message : "props feed unavailable");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [season]);

  return { data, loading, usingFixture, error };
}
