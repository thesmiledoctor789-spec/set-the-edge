// Live Draft Engine — folds provider pick events into the existing Draft
// Engine. Pure functions only; no timers, no recommendation logic.
//
// Responsibilities:
//  * map provider picks to local pool players (name+position matching)
//  * dedupe / order events (late + duplicate events are expected)
//  * apply new picks via the Draft Engine's own `draftPlayer`
//  * detect conflicts between local and provider state — never overwrite
import {
  draftPlaceholder,
  draftPlayer,
  isPlaceholderPlayerId,
} from "@/lib/draft/engine";
import type { Draft, PlayerSeed } from "@/lib/draft/models";
import type { LiveConflict, LivePick } from "./liveDraftModels";

export const LIVE_DRAFT_ENGINE_VERSION = "1.0.0";

// ── Player matching ────────────────────────────────────────────────────────────

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\.?$/g, "")
    .replace(/[^a-z]/g, "");
}

/**
 * Canonicalize a provider position string to the pool's position vocabulary.
 * Providers spell team defenses several ways (ESPN "D/ST", Sleeper "DEF",
 * others "D"), while the local pool uses "DST" — normalize so a real defense
 * pick matches its real pool player instead of falling back to a placeholder.
 */
export function normalizePosition(position: string): string {
  const p = position.toUpperCase().replace(/[^A-Z]/g, "");
  if (p === "DST" || p === "DEF" || p === "D") return "DST";
  if (p === "PK") return "K";
  return p;
}

export interface PlayerMatcher {
  /** Resolve provider identity metadata without constructing a draft pick. */
  matchIdentity(playerName: string, position: string): string | null;
  /** Resolve a provider pick to a local pool playerId, or null. */
  match(pick: LivePick): string | null;
}

/**
 * First-initial + last-name key, e.g. "Kenny Gainwell" and
 * "Kenneth Gainwell" both yield "k.gainwell". Providers frequently use
 * nickname first names (Kenny/Kenneth, Mike/Michael, Cam/Cameron), which
 * defeats full-name matching; the initial+surname form is nickname-proof.
 * Returns null when the name has fewer than two tokens.
 */
export function initialLastKey(name: string): string | null {
  const tokens = name
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\.?$/g, "")
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z]/g, ""))
    .filter(Boolean);
  if (tokens.length < 2) return null;
  return `${tokens[0][0]}.${tokens[tokens.length - 1]}`;
}

/** Build a matcher over the local player pool. Exact name+position first,
 *  then name-only, then first-initial+last-name+position (nickname-proof;
 *  only when unambiguous in the pool) — never position-only (too ambiguous). */
export function buildPlayerMatcher(pool: readonly PlayerSeed[]): PlayerMatcher {
  const byNamePos = new Map<string, string | null>(); // null = ambiguous
  const byName = new Map<string, string | null>(); // null = ambiguous
  const byInitialLastPos = new Map<string, string | null>(); // null = ambiguous
  for (const p of pool) {
    const name = normalizeName(p.name);
    const pos = normalizePosition(p.position);
    const npKey = `${name}|${pos}`;
    byNamePos.set(npKey, byNamePos.has(npKey) ? null : p.playerId);
    byName.set(name, byName.has(name) ? null : p.playerId);
    const il = initialLastKey(p.name);
    if (il !== null) {
      const key = `${il}|${pos}`;
      byInitialLastPos.set(key, byInitialLastPos.has(key) ? null : p.playerId);
    }
  }
  const matchIdentity = (
    playerName: string,
    position: string,
  ): string | null => {
      const name = normalizeName(playerName);
      const pos = normalizePosition(position);
      const exact = byNamePos.get(`${name}|${pos}`) ?? byName.get(name);
      if (exact != null) return exact;
      if (exact === null) return null; // ambiguous full name (± position) — never guess
      const il = initialLastKey(playerName);
      if (il === null) return null;
      return byInitialLastPos.get(`${il}|${pos}`) ?? null;
  };
  return {
    matchIdentity,
    match(pick: LivePick): string | null {
      return matchIdentity(pick.playerName, pick.position);
    },
  };
}

// ── Event folding ──────────────────────────────────────────────────────────────

export interface SyncResult {
  draft: Draft;
  /** Picks newly applied to the local draft this round. */
  applied: LivePick[];
  /** Provider picks that matched no local pool player (skipped). */
  unmatched: LivePick[];
  /** Unmatched picks applied as placeholders so the clock keeps moving
   *  (e.g. K/DST outside the pool). Subset of neither applied nor unmatched. */
  placeholders: LivePick[];
  /** Local vs provider disagreements. Sync must pause on these. */
  conflicts: LiveConflict[];
}

/**
 * Reconcile the provider's pick list with the local draft.
 *
 * `providerPicks` may contain duplicates and gaps (late events). Picks are
 * applied strictly in overall-pick order and only while they agree with —
 * or extend — local history. Any disagreement is reported as a conflict and
 * NOTHING past it is applied (never silently overwrite).
 *
 * `resolvedThroughPick`: overall picks at/below this number were already
 * reconciled by the user ("Keep Local") and must not re-conflict.
 */
export function syncProviderPicks(
  draft: Draft,
  providerPicks: readonly LivePick[],
  matcher: PlayerMatcher,
  resolvedThroughPick = 0,
): SyncResult {
  // Dedupe by overall pick, keep first occurrence, order ascending.
  const byOverall = new Map<number, LivePick>();
  for (const p of providerPicks) {
    if (!byOverall.has(p.overallPick)) byOverall.set(p.overallPick, p);
  }
  const ordered = [...byOverall.values()].sort(
    (a, b) => a.overallPick - b.overallPick,
  );

  const localByOverall = new Map<number, string>(); // overall -> playerId
  const localNameByOverall = new Map<number, string>();
  for (const pick of draft.draftHistory) {
    localByOverall.set(pick.overallPick, pick.player.playerId);
    localNameByOverall.set(pick.overallPick, pick.player.name);
  }

  let next = draft;
  const applied: LivePick[] = [];
  const unmatched: LivePick[] = [];
  const placeholders: LivePick[] = [];
  const conflicts: LiveConflict[] = [];

  for (const pick of ordered) {
    const localPlayerId = localByOverall.get(pick.overallPick);
    const matchedId = matcher.match(pick);

    if (localPlayerId !== undefined) {
      // Local already has this slot — verify agreement. Placeholder slots
      // never conflict: they exist precisely because the provider's player
      // isn't in the local pool.
      if (
        pick.overallPick > resolvedThroughPick &&
        matchedId !== null &&
        matchedId !== localPlayerId &&
        !isPlaceholderPlayerId(localPlayerId)
      ) {
        conflicts.push({
          overallPick: pick.overallPick,
          localPlayerName:
            localNameByOverall.get(pick.overallPick) ?? "Unknown",
          providerPlayerName: pick.playerName,
        });
      }
      continue;
    }

    // Stop applying the moment a conflict exists — order matters.
    if (conflicts.length > 0) break;

    // Only apply the pick that is actually on the clock; a gap in the
    // provider list (late event) pauses application until it fills.
    if (pick.overallPick !== next.currentOverallPick) {
      if (matchedId === null) unmatched.push(pick);
      continue;
    }
    if (next.draftComplete) break;

    // Unmatched (e.g. K/DST outside the pool) or no-longer-available player:
    // advance the clock with a placeholder instead of stalling the sync.
    if (
      matchedId === null ||
      !next.availablePlayers.some((p) => p.playerId === matchedId)
    ) {
      next = draftPlaceholder(next, {
        name: pick.playerName,
        // Normalize the provider spelling so a placeholder defense/kicker
        // lands under the pool's position vocabulary (DST/K) and is counted
        // consistently by roster-slot assignment and the draft grade.
        position: normalizePosition(pick.position),
      });
      placeholders.push(pick);
      continue;
    }
    next = draftPlayer(next, matchedId);
    applied.push(pick);
  }

  return { draft: next, applied, unmatched, placeholders, conflicts };
}

/** Rebuild helper for "Accept Sleeper": how many trailing local picks must
 *  be undone so provider history can replace them. */
export function firstConflictPick(conflicts: readonly LiveConflict[]): number {
  return Math.min(...conflicts.map((c) => c.overallPick));
}
