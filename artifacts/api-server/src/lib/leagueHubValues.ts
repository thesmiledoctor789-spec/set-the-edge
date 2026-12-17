/**
 * One feed of player values for a league's pages: every priced player's value in this league,
 * his positional rank under that pricing, and the best players nobody has rostered.
 */
import { pool } from "@workspace/db";
import { leaguePricing } from "./tradeCalculator";
import { teamPhotos } from "./sharedNfl/teamPhotos";

export interface AvailablePlayer { canonicalPlayerId: string; providerPlayerId: string | null; displayName: string; position: string; nflTeam: string | null; value: number; rank: string }
export interface LeagueHubValues {
  valuedBy: "MARKET" | "MY_RANKINGS";
  values: Record<string, number>;
  ranks: Record<string, string>;
  available: Record<string, AvailablePlayer[]>;
  /** teamId to that team's photo in this league. */
  teamPhotos: Record<string, string>;
}

const POSITIONS = ["QB", "RB", "WR", "TE"];
const PER_POSITION = 12;

/** Positional rank labels ("RB13") from values, highest first. */
export function rankLabels(values: ReadonlyMap<string, number>, positions: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const [id] of [...values].filter(([id, value]) => value > 0 && positions.has(id)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    const position = positions.get(id)!;
    const next = (counts.get(position) ?? 0) + 1;
    counts.set(position, next);
    out.set(id, `${position}${next}`);
  }
  return out;
}

/** The most valuable unrostered players at each position. */
export function topAvailable(values: ReadonlyMap<string, number>, positions: ReadonlyMap<string, string>, rostered: ReadonlySet<string>, perPosition = PER_POSITION): Map<string, string[]> {
  const out = new Map<string, string[]>(POSITIONS.map((position) => [position, []]));
  for (const [id, value] of [...values].sort((a, b) => b[1] - a[1])) {
    const list = out.get(String(positions.get(id) ?? ""));
    if (!list || value <= 0 || rostered.has(id) || list.length >= perPosition) continue;
    list.push(id);
  }
  return out;
}

export async function getLeagueHubValues(userId: string, leagueId: string, rankingSetId?: string | null): Promise<LeagueHubValues> {
  const { overview, market, values, rankedIds } = await leaguePricing(userId, leagueId, rankingSetId);
  const priced = values ?? new Map<string, number>();
  const ranks = rankLabels(priced, market.positions);
  const rostered = new Set<string>();
  for (const roster of overview.rosters) for (const player of roster.players) if (player.canonicalPlayerId) rostered.add(String(player.canonicalPlayerId));
  const free = topAvailable(priced, market.positions, rostered);
  const ids = [...free.values()].flat();
  const details = new Map<string, { display_name: string; nfl_team: string | null; provider_player_id: string | null }>();
  if (ids.length) {
    const rows = await pool.query<{ id: string; display_name: string; nfl_team: string | null; provider_player_id: string | null }>(
      `SELECT p.id, p.display_name, p.nfl_team,
              (SELECT pp.provider_player_id FROM player_provider_ids pp WHERE pp.canonical_player_id = p.id AND pp.provider = 'sleeper' AND pp.is_active = TRUE LIMIT 1) AS provider_player_id
         FROM canonical_players p WHERE p.id = ANY($1::text[])`, [ids]);
    for (const row of rows.rows) details.set(row.id, row);
  }
  const available: LeagueHubValues["available"] = {};
  for (const [position, list] of free) {
    available[position] = list.filter((id) => details.has(id)).map((id) => ({
      canonicalPlayerId: id, providerPlayerId: details.get(id)!.provider_player_id, displayName: details.get(id)!.display_name, position,
      nflTeam: details.get(id)!.nfl_team, value: Math.round(priced.get(id) ?? 0), rank: ranks.get(id) ?? position,
    }));
  }
  return {
    valuedBy: rankedIds && values ? "MY_RANKINGS" : "MARKET",
    values: Object.fromEntries([...priced].map(([id, value]) => [id, Math.round(value)])),
    ranks: Object.fromEntries(ranks), available, teamPhotos: await teamPhotos(leagueId),
  };
}
