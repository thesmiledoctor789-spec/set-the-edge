import type { QueryKey } from "@tanstack/react-query";

/**
 * Clerk sessions are user-scoped even when they address the same API URL.
 * Keep the session identity in every private query key so a cache entry can
 * never be reused for a different account.
 */
export function userQueryKey(
  userId: string | null | undefined,
  queryKey: QueryKey,
): QueryKey {
  return ["clerk-user", userId ?? "signed-out", ...queryKey];
}