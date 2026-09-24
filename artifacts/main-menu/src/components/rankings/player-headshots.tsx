import { createContext, useContext, useMemo, type ReactNode } from "react";
import { validatePlayerHeadshotUrl } from "./player-headshot-config";

export interface PlayerHeadshotRecord {
  canonicalPlayerId: string;
  url: string;
}

type ResolvePlayerHeadshot = (canonicalPlayerId: string) => string | null;

const PlayerHeadshotContext = createContext<ResolvePlayerHeadshot>(() => null);

export function createPlayerHeadshotResolver(headshots: readonly PlayerHeadshotRecord[]): ResolvePlayerHeadshot {
  const byCanonicalId = new Map<string, string>();
  for (const headshot of headshots) {
    if (!headshot?.canonicalPlayerId || byCanonicalId.has(headshot.canonicalPlayerId)) continue;
    const url = validatePlayerHeadshotUrl(headshot.url);
    if (url) byCanonicalId.set(headshot.canonicalPlayerId, url);
  }
  return canonicalPlayerId => byCanonicalId.get(canonicalPlayerId) ?? null;
}

export function PlayerHeadshotProvider({
  headshots,
  children,
}: {
  headshots: readonly PlayerHeadshotRecord[];
  children: ReactNode;
}) {
  const resolve = useMemo(() => createPlayerHeadshotResolver(headshots), [headshots]);
  return <PlayerHeadshotContext.Provider value={resolve}>{children}</PlayerHeadshotContext.Provider>;
}

export function usePlayerHeadshot(canonicalPlayerId: string) {
  return useContext(PlayerHeadshotContext)(canonicalPlayerId);
}
/** Read-only access to the existing resolver (used by exports; never fetches). */
export function usePlayerHeadshotResolver() {
  return useContext(PlayerHeadshotContext);
}
