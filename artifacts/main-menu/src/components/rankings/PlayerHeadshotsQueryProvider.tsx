import { getGetPlayerHeadshotsQueryKey, useGetPlayerHeadshots } from "@workspace/api-client-react";
import type { ReactNode } from "react";
import { PlayerHeadshotProvider } from "./player-headshots";
import { PLAYER_HEADSHOT_REQUEST_TIMEOUT_MS } from "./player-headshot-config";

const EMPTY_HEADSHOTS: never[] = [];
const HEADSHOT_REQUEST_OPTIONS: RequestInit = {
  get signal() {
    return AbortSignal.timeout(PLAYER_HEADSHOT_REQUEST_TIMEOUT_MS);
  },
};

export function PlayerHeadshotsQueryProvider({ children }: { children: ReactNode }) {
  const { data } = useGetPlayerHeadshots({
    query: {
      queryKey: getGetPlayerHeadshotsQueryKey(),
      staleTime: 5 * 60_000,
      gcTime: 15 * 60_000,
      retry: false,
      retryOnMount: false,
      refetchOnWindowFocus: false,
    },
    // The getter creates a fresh timeout signal for every generated queryFn run.
    request: HEADSHOT_REQUEST_OPTIONS,
  });
  return (
    <PlayerHeadshotProvider headshots={data?.headshots ?? EMPTY_HEADSHOTS}>
      {children}
    </PlayerHeadshotProvider>
  );
}