// Static K / D-ST seed data for the 2026 season.
//
// Bug 3: kickers and team defenses are now REAL first-class draftable players,
// not display-name placeholders. Each seed row is promoted to a proper
// PlayerSeed (stable id, position "K"/"DST", team-derived bye, rank-mapped
// late-round ADP) that flows through the same pool → projections → rankings →
// draft availability → roster slots → simulation → recommendation → board
// lifecycle as every QB/RB/WR/TE. The Draft Engine's placeholder mechanism is
// retained ONLY as a live-sync fallback for provider picks that have no match
// in the local pool. Each row's rough consensus ordinal rank (1 = best) drives
// both its ADP and its default projection.
import type { PlayerSeed } from "@/lib/draft/models";
import { byeWeekForTeam } from "@/lib/draft/byeWeeks";
import { buildKdstProjection } from "@/lib/projections/projectionService";

export interface KdstSeed {
  /** Display name, e.g. "Brandon Aubrey" or "49ers D/ST". */
  name: string;
  /** NFL team code, e.g. "DAL". */
  nflTeam: string;
  /** Rough consensus ordinal rank (1 = best). Display/order only. */
  rank: number;
}

/** Top kickers by rough 2026 consensus (name + NFL team). */
export const KICKER_SEED: KdstSeed[] = [
  { name: "Brandon Aubrey", nflTeam: "DAL", rank: 1 },
  { name: "Jake Bates", nflTeam: "DET", rank: 2 },
  { name: "Cameron Dicker", nflTeam: "LAC", rank: 3 },
  { name: "Chris Boswell", nflTeam: "PIT", rank: 4 },
  { name: "Ka'imi Fairbairn", nflTeam: "HOU", rank: 5 },
  { name: "Harrison Butker", nflTeam: "KC", rank: 6 },
  { name: "Tyler Bass", nflTeam: "BUF", rank: 7 },
  { name: "Jason Sanders", nflTeam: "MIA", rank: 8 },
  { name: "Wil Lutz", nflTeam: "DEN", rank: 9 },
  { name: "Chase McLaughlin", nflTeam: "TB", rank: 10 },
  { name: "Jake Elliott", nflTeam: "PHI", rank: 11 },
  { name: "Younghoe Koo", nflTeam: "ATL", rank: 12 },
  { name: "Evan McPherson", nflTeam: "CIN", rank: 13 },
  { name: "Matt Gay", nflTeam: "WAS", rank: 14 },
  { name: "Cairo Santos", nflTeam: "CHI", rank: 15 },
  { name: "Jason Myers", nflTeam: "SEA", rank: 16 },
  { name: "Brandon McManus", nflTeam: "GB", rank: 17 },
  { name: "Joshua Karty", nflTeam: "LAR", rank: 18 },
  { name: "Cam Little", nflTeam: "JAX", rank: 19 },
  { name: "Will Reichard", nflTeam: "MIN", rank: 20 },
  { name: "Tyler Loop", nflTeam: "BAL", rank: 21 },
  { name: "Spencer Shrader", nflTeam: "IND", rank: 22 },
  { name: "Chad Ryland", nflTeam: "ARI", rank: 23 },
  { name: "Andres Borregales", nflTeam: "NE", rank: 24 },
  { name: "Graham Gano", nflTeam: "NYG", rank: 25 },
  { name: "Daniel Carlson", nflTeam: "LV", rank: 26 },
  { name: "Jake Moody", nflTeam: "SF", rank: 27 },
  { name: "Eddy Piñeiro", nflTeam: "NO", rank: 28 },
  { name: "Nick Folk", nflTeam: "NYJ", rank: 29 },
  { name: "Dustin Hopkins", nflTeam: "CLE", rank: 30 },
  { name: "Joey Slye", nflTeam: "TEN", rank: 31 },
  { name: "Riley Patterson", nflTeam: "CAR", rank: 32 },
];

/** All 32 team defenses ("<Nickname> D/ST" + NFL team). */
export const DST_SEED: KdstSeed[] = [
  { name: "Broncos D/ST", nflTeam: "DEN", rank: 1 },
  { name: "Texans D/ST", nflTeam: "HOU", rank: 2 },
  { name: "Eagles D/ST", nflTeam: "PHI", rank: 3 },
  { name: "Vikings D/ST", nflTeam: "MIN", rank: 4 },
  { name: "Ravens D/ST", nflTeam: "BAL", rank: 5 },
  { name: "Steelers D/ST", nflTeam: "PIT", rank: 6 },
  { name: "Bills D/ST", nflTeam: "BUF", rank: 7 },
  { name: "Chargers D/ST", nflTeam: "LAC", rank: 8 },
  { name: "Packers D/ST", nflTeam: "GB", rank: 9 },
  { name: "Lions D/ST", nflTeam: "DET", rank: 10 },
  { name: "Chiefs D/ST", nflTeam: "KC", rank: 11 },
  { name: "Seahawks D/ST", nflTeam: "SEA", rank: 12 },
  { name: "Buccaneers D/ST", nflTeam: "TB", rank: 13 },
  { name: "Commanders D/ST", nflTeam: "WAS", rank: 14 },
  { name: "49ers D/ST", nflTeam: "SF", rank: 15 },
  { name: "Raiders D/ST", nflTeam: "LV", rank: 16 },
  { name: "Rams D/ST", nflTeam: "LAR", rank: 17 },
  { name: "Cardinals D/ST", nflTeam: "ARI", rank: 18 },
  { name: "Bengals D/ST", nflTeam: "CIN", rank: 19 },
  { name: "Colts D/ST", nflTeam: "IND", rank: 20 },
  { name: "Cowboys D/ST", nflTeam: "DAL", rank: 21 },
  { name: "Jets D/ST", nflTeam: "NYJ", rank: 22 },
  { name: "Bears D/ST", nflTeam: "CHI", rank: 23 },
  { name: "Dolphins D/ST", nflTeam: "MIA", rank: 24 },
  { name: "Falcons D/ST", nflTeam: "ATL", rank: 25 },
  { name: "Browns D/ST", nflTeam: "CLE", rank: 26 },
  { name: "Saints D/ST", nflTeam: "NO", rank: 27 },
  { name: "Patriots D/ST", nflTeam: "NE", rank: 28 },
  { name: "Giants D/ST", nflTeam: "NYG", rank: 29 },
  { name: "Jaguars D/ST", nflTeam: "JAX", rank: 30 },
  { name: "Titans D/ST", nflTeam: "TEN", rank: 31 },
  { name: "Panthers D/ST", nflTeam: "CAR", rank: 32 },
];

/** Position tag used for placeholder K picks. */
export const KICKER_POSITION = "K";
/** Position tag used for placeholder D/ST picks. */
export const DST_POSITION = "DST";

/** Seed rows for a K/DST position tag ("K" or "DST"), rank-sorted. */
export function seedForPosition(position: string): KdstSeed[] {
  const pos = position.toUpperCase();
  if (pos === KICKER_POSITION) return KICKER_SEED;
  if (pos === DST_POSITION || pos === "DEF" || pos === "D/ST") return DST_SEED;
  return [];
}

/** True when a position tag refers to a K or D/ST seed slot. */
export function isKdstPosition(position: string): boolean {
  const pos = position.toUpperCase();
  return (
    pos === KICKER_POSITION ||
    pos === DST_POSITION ||
    pos === "DEF" ||
    pos === "D/ST"
  );
}

/**
 * Seed K/DST rows for a position that have not yet been drafted, given the set
 * of already-taken display names (from draftHistory placeholder picks). Sorted
 * by consensus rank so the best remaining option is first.
 */
export function availableKdst(
  position: string,
  takenNames: ReadonlySet<string>,
): KdstSeed[] {
  return seedForPosition(position).filter((s) => !takenNames.has(s.name));
}

// ── Real player seed rows ────────────────────────────────────────────────────
// K/DST become first-class PlayerSeed rows. Ids are stable and derived from
// the NFL team ("k-<team>" / "dst-<team>") so a saved ranking or keeper id
// survives pool rebuilds. ADP maps the seed rank into a realistic late-round
// band (K/DST come off the board near the end of typical drafts), preserving
// rank order. Projections come from the same projection service the rest of
// the pool uses, so no engine ever sees an undefined/NaN projection.

/** Kickers occupy roughly ADP 140–210 in rank order. */
const KICKER_ADP_BASE = 140;
const KICKER_ADP_STEP = 2.2;
/** Defenses occupy roughly ADP 150–220 in rank order. */
const DST_ADP_BASE = 150;
const DST_ADP_STEP = 2.2;

function seedToPlayer(
  seed: KdstSeed,
  position: string,
  idPrefix: string,
  adpBase: number,
  adpStep: number,
): PlayerSeed {
  const teamKey = seed.nflTeam.toLowerCase();
  return {
    playerId: `${idPrefix}-${teamKey}`,
    name: seed.name,
    position,
    nflTeam: seed.nflTeam,
    // Bye is a property of the NFL team — always team-derived.
    byeWeek: byeWeekForTeam(seed.nflTeam),
    adp: adpBase + (seed.rank - 1) * adpStep,
    defaultProjection: buildKdstProjection(position, seed.rank),
  };
}

/** All kickers as real, draftable PlayerSeed rows (rank-ordered). */
export const KICKER_PLAYERS: PlayerSeed[] = KICKER_SEED.map((s) =>
  seedToPlayer(s, KICKER_POSITION, "k", KICKER_ADP_BASE, KICKER_ADP_STEP),
);

/** All team defenses as real, draftable PlayerSeed rows (rank-ordered). */
export const DST_PLAYERS: PlayerSeed[] = DST_SEED.map((s) =>
  seedToPlayer(s, DST_POSITION, "dst", DST_ADP_BASE, DST_ADP_STEP),
);

/** True when a playerId belongs to a real K/DST seed row. */
export function isKdstPlayerId(playerId: string): boolean {
  return playerId.startsWith("k-") || playerId.startsWith("dst-");
}

