import { useEffect, useState } from "react";
import { customFetch, type LeagueOverview } from "@workspace/api-client-react";
import { PlayerAvatar, PlayerName, useLeagueSource } from "./LeaguePlayers";
import { Panel } from "./LeagueUi";

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
const TAG: Record<string, string> = { QB: "#e8628f", RB: "#3fc3ae", WR: "#5ea9ee", TE: "#f0a55a" };

interface Defense { team: string; opponent: string; home: boolean; kickoff: string | null; games: number; pointsPerGame: number; opponentAllows: number | null; projected: number }

/** The best players nobody has rostered, by position, and the defenses with the best matchups this week. */
export function WaiverBoard({ overview }: { overview: LeagueOverview }) {
  const { available } = useLeagueSource();
  const week = overview.observedWeek;
  const [defenses, setDefenses] = useState<Defense[] | null>(null);
  useEffect(() => {
    if (!week) return;
    let current = true;
    void customFetch<{ defenses?: Defense[] }>(`/api/shared/nfl/defenses?season=${encodeURIComponent(overview.league.season)}&week=${week}`, { method: "GET" })
      .then((body) => { if (current) setDefenses(Array.isArray(body?.defenses) ? body.defenses : []); })
      .catch(() => { if (current) setDefenses([]); });
    return () => { current = false; };
  }, [overview.league.season, week]);

  const rostered = new Set(overview.rosters.flatMap((roster) => roster.players.filter((player) => ["DEF", "DST"].includes((player.position ?? "").toUpperCase())).map((player) => (player.nflTeam || player.providerPlayerId || "").toUpperCase())));
  const alias = (team: string) => (team === "WSH" ? ["WSH", "WAS"] : [team]);
  const freeDefenses = (defenses ?? []).filter((defense) => !alias(defense.team).some((code) => rostered.has(code))).slice(0, 8);
  const hasPlayers = POSITIONS.some((position) => (available[position] ?? []).length > 0);
  if (!hasPlayers && !freeDefenses.length) return null;

  return (
    <div className="space-y-4" data-testid="waiver-board">
      {hasPlayers && (
        <Panel className="p-5">
          <h3 className="font-display text-lg font-bold text-foreground">Top available</h3>
          <div className="mt-3 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {POSITIONS.map((position) => (
              <div key={position} className="min-w-0" data-testid={`available-${position}`}>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{position}</p>
                <ul className="space-y-1.5">
                  {(available[position] ?? []).slice(0, 8).map((player) => (
                    <li key={player.canonicalPlayerId} className="flex items-center gap-2 text-sm">
                      <PlayerAvatar player={player} size={26} />
                      <span className="min-w-0 flex-1 truncate"><PlayerName player={player} className="font-medium text-foreground" /> <span className="text-xs text-muted-foreground">{player.nflTeam ?? ""}</span></span>
                      <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#10231c]" style={{ background: TAG[position] }}>{player.rank}</span>
                      <span className="w-11 shrink-0 text-right tabular-nums text-muted-foreground">{player.value.toLocaleString()}</span>
                    </li>
                  ))}
                  {(available[position] ?? []).length === 0 && <li className="text-sm text-muted-foreground">None</li>}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      )}
      {freeDefenses.length > 0 && (
        <Panel className="overflow-hidden">
          <h3 className="px-5 pt-5 font-display text-lg font-bold text-foreground">Defenses for Week {week}</h3>
          <div className="overflow-x-auto">
            <table className="mt-2 w-full whitespace-nowrap text-sm" data-testid="waiver-defenses">
              <thead>
                <tr className="border-b border-border/60 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-2">Defense</th><th className="px-3 py-2">Matchup</th><th className="px-3 py-2 text-right">Points per game</th><th className="px-3 py-2 text-right">Opponent allows</th><th className="px-5 py-2 text-right">Projected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {freeDefenses.map((defense) => (
                  <tr key={defense.team}>
                    <td className="px-5 py-2"><span className="flex items-center gap-2 font-medium text-foreground"><PlayerAvatar player={{ position: "DEF", nflTeam: defense.team, displayName: defense.team }} size={26} />{defense.team}</span></td>
                    <td className="px-3 py-2 text-muted-foreground">{defense.home ? "vs" : "@"} {defense.opponent}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{defense.pointsPerGame.toFixed(1)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{defense.opponentAllows == null ? "-" : defense.opponentAllows.toFixed(1)}</td>
                    <td className="px-5 py-2 text-right font-semibold tabular-nums text-foreground">{defense.projected.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
