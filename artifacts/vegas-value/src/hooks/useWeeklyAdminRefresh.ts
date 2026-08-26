import { useAuth } from "@clerk/react";
import { useCallback, useState } from "react";
import { useAdminAccess } from "./useAdminAccess";

export function useWeeklyAdminRefresh(
  refetchBoard: () => void,
  enabled = true,
) {
  const { getToken } = useAuth();
  const isAdmin = useAdminAccess(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error("Admin session unavailable");
      const response = await fetch("/api/admin/weekly-odds/refresh", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Refresh failed (HTTP ${response.status})`);
      const payload = (await response.json()) as {
        ok?: boolean;
        result?: { status?: string };
        board?: { statusNote?: string | null };
      };
      refetchBoard();
      if (!payload.ok) {
        setError(
          payload.board?.statusNote ??
            `Refresh did not commit (${payload.result?.status ?? "unknown"})`,
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Weekly refresh failed");
    } finally {
      setRefreshing(false);
    }
  }, [getToken, refetchBoard]);

  return { isAdmin, refreshing, error, refresh };
}