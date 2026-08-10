// Roster slot assignment — pure display helper that arranges a team's
// drafted players into the league's starting lineup slots (QB/RB/WR/TE/
// FLX/SFLX) with overflow going to the bench, matching how the platform
// presents a roster. No engine logic; assignment is greedy in draft order.
import type { Player } from "@/lib/draft/models";
import type { League } from "@/lib/league";

export type SlotKind =
  | "QB"
  | "RB"
  | "WR"
  | "TE"
  | "FLX"
  | "SFLX"
  | "K"
  | "DST"
  | "BN";

export interface RosterSlot {
  /** Display label, e.g. "QB", "RB", "FLX", "BN". */
  label: SlotKind;
  player: Player | null;
  /** True for bench rows. */
  bench: boolean;
}

const FLEX_ELIGIBLE = new Set(["RB", "WR", "TE"]);
const SUPERFLEX_ELIGIBLE = new Set(["QB", "RB", "WR", "TE"]);

/** Fold D/ST aliases (DEF, D/ST) onto the "DST" slot label. */
function normalizePosition(position: string): string {
  const pos = position.toUpperCase();
  if (pos === "DEF" || pos === "D/ST") return "DST";
  return pos;
}

/**
 * Assign a roster (in draft order) to starting slots, then bench.
 * Each player fills the first open slot of their position, then FLX,
 * then SFLX; anything left is bench. Bench always shows at least the
 * league's configured bench spots, growing if a team overdrafts.
 */
export function assignRosterSlots(
  roster: readonly Player[],
  league: League,
): RosterSlot[] {
  const starters: RosterSlot[] = [];
  const add = (label: SlotKind, count: number) => {
    for (let i = 0; i < count; i++)
      starters.push({ label, player: null, bench: false });
  };
  add("QB", league.qbSlots);
  add("RB", league.rbSlots);
  add("WR", league.wrSlots);
  add("TE", league.teSlots);
  add("FLX", league.flexSlots);
  if (league.superflex) add("SFLX", 1);
  add("K", league.kSlots);
  add("DST", league.defSlots);

  const bench: RosterSlot[] = [];
  for (const player of roster) {
    const pos = normalizePosition(player.position);
    const slot =
      starters.find((s) => !s.player && s.label === pos) ??
      starters.find(
        (s) => !s.player && s.label === "FLX" && FLEX_ELIGIBLE.has(pos),
      ) ??
      starters.find(
        (s) => !s.player && s.label === "SFLX" && SUPERFLEX_ELIGIBLE.has(pos),
      );
    if (slot) slot.player = player;
    else bench.push({ label: "BN", player, bench: true });
  }
  while (bench.length < league.benchSpots) {
    bench.push({ label: "BN", player: null, bench: true });
  }
  return [...starters, ...bench];
}
