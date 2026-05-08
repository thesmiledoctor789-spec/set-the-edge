import { useEffect, useRef } from "react";
import { useAuth } from "@clerk/react";
import { useDraft } from "@/context/DraftContext";
import { upsertDraftHistory, getDraftHistory } from "@/lib/draftHistory";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

async function apiCall(path: string, options?: RequestInit) {
  return fetch(`${BASE}/api/user/drafts${path}`, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...options?.headers },
  });
}

export function useDraftSync() {
  const { isSignedIn, isLoaded } = useAuth();
  const { state, isStarted, draftId } = useDraft();
  const syncedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    if (!isLoaded || !isSignedIn || syncedRef.current) return;
    syncedRef.current = true;

    (async () => {
      try {
        const res = await apiCall("");
        if (!res.ok) return;
        const { drafts } = (await res.json()) as {
          drafts: Array<{
            id: string;
            picks_count: number;
            total_rounds: number;
            started_at: string;
            updated_at: string;
          }>;
        };
        for (const d of drafts) {
          upsertDraftHistory({
            id: d.id,
            startedAt: d.started_at,
            lastUpdatedAt: d.updated_at,
            teams: 12,
            picksCount: d.picks_count,
          });
        }
      } catch {
        /* ignore */
      }
    })();
  }, [isSignedIn, isLoaded]);

  useEffect(() => {
    if (isLoaded && !isSignedIn) syncedRef.current = false;
  }, [isSignedIn, isLoaded]);

  useEffect(() => {
    if (!isSignedIn || !isStarted) return;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      try {
        const entry = getDraftHistory().find((e) => e.id === draftId);
        await apiCall(`/${draftId}`, {
          method: "PUT",
          body: JSON.stringify({
            state,
            picksCount: state.picks.length,
            totalRounds: state.totalRounds,
            startedAt: entry?.startedAt ?? new Date().toISOString(),
          }),
        });
      } catch {
        /* ignore */
      }
    }, 1500);
    return () => clearTimeout(timerRef.current);
  }, [state, isSignedIn, isStarted, draftId]);
}
