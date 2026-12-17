/**
 * Re-score the market board for a scoring format.
 *
 * Market values arrive as one list with no scoring split, and are treated as
 * PPR values in a standard 12-team league. For half-PPR and standard each
 * player's value moves by how his edge over a replacement player at his
 * position changes under that scoring. Nothing is moved by position alone.
 */
import { BASELINE_SHAPE, SCORING_PRESETS, isPosition, valuePlayers, type Position, type ScoringPreset, type StatLine } from "./engine.js";

interface BoardPlayer { rank: number; canonicalPlayerId: string; position: string; marketValue: number | null; baselineValue: number }
interface Board<P extends BoardPlayer> { status: string; scoringFormat: ScoringPreset; players: P[]; warnings: string[] }

const SEED_ONLY = /^Seed-only baseline/;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export function applyScoringFormat<P extends BoardPlayer, B extends Board<P>>(board: B, statLines: ReadonlyMap<string, StatLine>, statsSeason: number | null): B {
  if (!board.players.length) return board;
  const describe = (text: string) => [text, ...board.warnings.filter((warning) => !SEED_ONLY.test(warning))];
  if (board.scoringFormat === "PPR") {
    return { ...board, warnings: describe("Values are market values, read as PPR in a 12-team league. Half-PPR and standard are re-scored from them; weekly and rest-of-season views use the same values.") };
  }
  if (!statLines.size) {
    return { ...board, warnings: describe("Player stat lines are not available yet, so these are the PPR market values without a scoring adjustment.") };
  }
  const inputs = board.players.filter((player) => isPosition(player.position) && player.baselineValue > 0)
    .map((player) => ({ id: player.canonicalPlayerId, position: player.position as Position, marketValue: player.baselineValue, stats: statLines.get(player.canonicalPlayerId) ?? null }));
  const valued = valuePlayers(inputs, { shape: BASELINE_SHAPE, rules: SCORING_PRESETS[board.scoringFormat] });
  const byId = new Map(valued.players.map((player) => [player.id, player]));
  // A player with no stat line yet (a rookie, a long injury) moves with the typical player at his position.
  const typical = new Map<string, number>();
  for (const position of ["QB", "RB", "WR", "TE"]) {
    const factors = valued.players.filter((player) => player.position === position && player.adjusted).map((player) => player.factor);
    typical.set(position, factors.length ? median(factors) : 1);
  }
  let adjusted = 0;
  const players = board.players.map((player) => {
    const result = byId.get(player.canonicalPlayerId);
    if (!result) return player;
    if (result.adjusted) adjusted += 1;
    const factor = result.adjusted ? result.factor : typical.get(player.position) ?? 1;
    return { ...player, baselineValue: Math.round(player.baselineValue * factor) };
  });
  players.sort((a, b) => b.baselineValue - a.baselineValue || (a.canonicalPlayerId < b.canonicalPlayerId ? -1 : a.canonicalPlayerId > b.canonicalPlayerId ? 1 : 0));
  players.forEach((player, index) => { player.rank = index + 1; });
  const label = board.scoringFormat === "HALF_PPR" ? "half-PPR" : "standard";
  return {
    ...board, players,
    warnings: describe(`Market values re-scored for ${label}: each player moves by how his points over a replacement player change, using ${statsSeason ?? "this"} season stat lines (${adjusted} of ${players.length} players; the rest move with the typical player at their position).`),
  };
}
