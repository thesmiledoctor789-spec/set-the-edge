/**
 * Thin wrappers over the generated publication-history and player-membership
 * hooks. Keys stay the generated `/api/rankings/sets/...` keys on purpose:
 * App's UserQueryCacheBoundary clears the whole cache on any sign-out/account
 * switch, and RankingsExperience's premium-revoke predicate removes every
 * `/api/rankings/sets` key; a "clerk-user" prefix would escape that revoke.
 * Queries also stay disabled until Clerk reports a signed-in user.
 */
import { useAuth } from "@clerk/react";
import {
  getGetRankingSetPublicationQueryKey,
  getListRankingSetPublicationsQueryKey,
  getSearchRankingPlayerCandidatesQueryKey,
  useAddRankingSetPlayer,
  useGetRankingSetPublication,
  useListRankingSetPublications,
  useRestoreRankingSetPublication,
  useSearchRankingPlayerCandidates,
  type SearchRankingPlayerCandidatesPosition,
} from "@workspace/api-client-react";

export function useRankingPublications(id: string, enabled: boolean) {
  const { userId, isLoaded } = useAuth();
  return useListRankingSetPublications(id, {
    query: {
      queryKey: getListRankingSetPublicationsQueryKey(id),
      enabled: enabled && !!id && isLoaded && !!userId,
      staleTime: 30_000,
    },
  });
}

export function useRankingPublicationDetail(id: string, snapshotId: string | null) {
  const { userId, isLoaded } = useAuth();
  return useGetRankingSetPublication(id, snapshotId ?? "", {
    query: {
      queryKey: getGetRankingSetPublicationQueryKey(id, snapshotId ?? ""),
      enabled: !!id && !!snapshotId && isLoaded && !!userId,
      // Published snapshots are immutable.
      staleTime: Infinity,
    },
  });
}

export function usePlayerCandidates(id: string, name: string, position: SearchRankingPlayerCandidatesPosition | "") {
  const { userId, isLoaded } = useAuth();
  const trimmed = name.trim();
  const params = { name: trimmed, position: (position || "QB") as SearchRankingPlayerCandidatesPosition };
  return useSearchRankingPlayerCandidates(id, params, {
    query: {
      queryKey: getSearchRankingPlayerCandidatesQueryKey(id, params),
      enabled: !!id && trimmed.length >= 2 && !!position && isLoaded && !!userId,
      staleTime: 60_000,
    },
  });
}

export const useRestoreRankingPublication = () => useRestoreRankingSetPublication();
export const useAddRankingPlayer = () => useAddRankingSetPlayer();

export const publicationsKeyFor = (id: string) => getListRankingSetPublicationsQueryKey(id);

export const errorStatus = (error: unknown) =>
  error && typeof error === "object" && "status" in error ? (error as { status?: number }).status : undefined;
