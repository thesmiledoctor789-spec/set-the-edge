// Projection Resolver — the single place that answers the question
// "what is this player's active projection?".
//
// Every downstream consumer (fantasy point calculator, player value service,
// future recommendation engine) goes through this resolver instead of reading
// defaultProjection directly, so custom/edited projections take effect
// everywhere automatically once they exist.
import type { ProjectionSource } from "./types";

/** The minimal shape the resolver needs — any player-like object works. */
export interface HasProjections {
  defaultProjection: ProjectionSource;
  customProjection: ProjectionSource | null;
}

/** Custom projection wins when present; otherwise the default provider's. */
export function getActiveProjection(player: HasProjections): ProjectionSource {
  return player.customProjection ?? player.defaultProjection;
}

/**
 * Returns a copy of `player` with the custom projection set (or cleared with
 * null) and `activeProjection` kept in sync. Future projection-editing UI
 * should mutate players only through this helper.
 */
export function withCustomProjection<
  T extends HasProjections & { activeProjection: ProjectionSource },
>(player: T, custom: ProjectionSource | null): T {
  const next = { ...player, customProjection: custom };
  return { ...next, activeProjection: getActiveProjection(next) };
}
