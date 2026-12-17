import { RankOverTime, TeamValueBars, TeamValueTable } from "./TeamInsights";
import { useMemo } from "react";
import { Link } from "wouter";
import type { LeagueOverview, LeagueOverviewMatchup } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { formatRecord, formatPoints, getMatchupOutcome } from "./LeagueHelpers";
import { LeagueSettingsDetails } from "./LeagueSettingsDetails";
import { Panel, YouBadge, selectedTeamIdOf } from "./LeagueUi";
import { calculateLuck, formatLuck } from "./luck/luck";

interface LeagueOverviewTabProps {
  overview: LeagueOverview;
  onChangeTeam: (teamId: string) => void;
  onViewRoster?: () => void;
  onViewLuck?: () => void;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-muted/30 px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={`mt-0.5 font-display text-2xl font-bold tabular-nums ${tone ?? "text-foreground"}`}>{value}</p>
    </div>
  );
}

function MatchupLine({ matchup, teamId, label, href }: { matchup: LeagueOverviewMatchup; teamId: string; label: string; href: string }) {
  const me = matchup.participants.find(participant => participant.teamId === teamId);
  const opponent = matchup.participants.find(participant => participant.teamId !== teamId);
  const outcome = getMatchupOutcome(matchup, teamId);
  const badge = outcome === "W" ? "bg-emerald-500/15 text-emerald-500" : outcome === "L" ? "bg-rose-500/15 text-rose-500" : "bg-muted/50 text-muted-foreground";
  return (
    <li>
      <Link href={href} className="flex h-11 items-center gap-3 rounded-md px-1 text-sm hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" data-testid={`your-game-week-${matchup.week}`}>
      <span className="w-16 shrink-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${badge}`}>{outcome ?? "–"}</span>
      <span className="min-w-0 flex-1 truncate text-foreground">vs {opponent?.teamName || "TBD"}</span>
      {outcome === null && !(me?.score || opponent?.score)
        ? <span className="shrink-0 text-muted-foreground">Upcoming</span>
        : <span className="shrink-0 tabular-nums text-foreground">{formatPoints(me?.score)} – {formatPoints(opponent?.score)}</span>}
      </Link>
    </li>
  );
}

export function LeagueOverviewTab({ overview, onChangeTeam, onViewRoster, onViewLuck }: LeagueOverviewTabProps) {
  const { league, standings, teams, matchups, observedWeek } = overview;
  const selectedTeamId = selectedTeamIdOf(overview);
  const selectedTeam = (selectedTeamId ? teams.find(team => team.id === selectedTeamId) : null) || league.access?.selectedTeam;
  // Some leagues come back without a rank on each row, so fall back to
  // ordering by wins, then points for.
  const hasRanks = standings.rows.length > 0 && standings.rows.every(row => row.rank != null);
  const rows = hasRanks
    ? [...standings.rows].sort((a, b) => a.rank! - b.rank!)
    : [...standings.rows].sort((a, b) =>
        (b.wins ?? 0) + (b.ties ?? 0) / 2 - ((a.wins ?? 0) + (a.ties ?? 0) / 2) || (b.pointsFor ?? 0) - (a.pointsFor ?? 0));
  const place = (teamId: string | null | undefined) => {
    const index = rows.findIndex(row => row.teamId === teamId);
    return index < 0 ? null : (hasRanks ? rows[index]!.rank! : index + 1);
  };
  const standing = selectedTeamId ? standings.rows.find(row => row.teamId === selectedTeamId) : null;
  const myPlace = place(selectedTeamId);
  const luck = useMemo(() => calculateLuck(overview), [overview]);
  const myLuck = selectedTeamId ? luck.teams.find(team => team.teamId === selectedTeamId) : null;

  const mine = selectedTeamId
    ? matchups.filter(matchup => matchup.participants.some(participant => participant.teamId === selectedTeamId)).sort((a, b) => a.week - b.week)
    : [];
  const current = observedWeek !== null ? mine.find(matchup => matchup.week === observedWeek) : undefined;
  const recent = mine.filter(matchup => observedWeek === null || matchup.week < observedWeek).reverse();
  const gameHref = (week: number) => `/leagues/${league.id}/matchups?week=${week}`;

  return (
    <div className="space-y-6">
    <div className="grid items-start gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Panel className="p-5 sm:p-6">
          {selectedTeam ? (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">Your team</p>
                  <h3 className="truncate font-display text-2xl font-bold text-foreground">{selectedTeam.name}</h3>
                </div>
                <div className="flex shrink-0 gap-2">
                  {onViewRoster && <Button variant="outline" size="sm" className="rounded-full" data-testid="button-full-roster" onClick={onViewRoster}>View roster</Button>}
                  <Button variant="ghost" size="sm" className="rounded-full" onClick={() => onChangeTeam(selectedTeam.id)}>Change Team</Button>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Rank" value={myPlace ? `#${myPlace}` : "-"} />
                <Stat label="Record" value={formatRecord(standing)} />
                <Stat label="Points for" value={standing?.pointsFor != null ? standing.pointsFor.toFixed(0) : "-"} />
                <button type="button" onClick={onViewLuck} disabled={!onViewLuck} className="text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-xl">
                  <Stat label="Luck" value={myLuck ? formatLuck(myLuck.luck) : "-"} tone={myLuck ? (myLuck.luck >= 0 ? "text-emerald-500" : "text-rose-500") : undefined} />
                </button>
              </div>
            </>
          ) : (
            <div className="text-center">
              <h3 className="font-display text-lg font-bold text-foreground">Which team is yours?</h3>
              <p className="mt-1 text-sm text-muted-foreground">Pick your team to see your matchups, record and luck.</p>
              <Button size="sm" className="mt-4 rounded-full" onClick={() => onChangeTeam("__none__")}>Select Your Team</Button>
            </div>
          )}
        </Panel>

        {selectedTeamId && (current || recent.length > 0) && (
          <Panel className="p-5 sm:p-6">
            <h3 className="font-display text-lg font-bold text-foreground">Your games</h3>
            <ul className="mt-2 max-h-[11.25rem] divide-y divide-border/40 overflow-y-auto pr-1" data-testid="your-games">
              {current && <MatchupLine matchup={current} teamId={selectedTeamId} label={`Wk ${current.week}`} href={gameHref(current.week)} />}
              {recent.map(matchup => <MatchupLine key={matchup.id} matchup={matchup} teamId={selectedTeamId} label={`Wk ${matchup.week}`} href={gameHref(matchup.week)} />)}
            </ul>
          </Panel>
        )}

        <Panel className="p-5 sm:p-6">
          <details>
            <summary className="cursor-pointer list-none font-display text-lg font-bold text-foreground focus:outline-none focus-visible:underline">League Settings</summary>
            <div className="mt-4"><LeagueSettingsDetails league={league} /></div>
          </details>
        </Panel>
      </div>

      <Panel className="min-w-0 overflow-hidden">
        <h3 className="px-5 pt-5 font-display text-lg font-bold text-foreground">Standings</h3>
        {rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-2 text-left">Team</th>
                  <th className="whitespace-nowrap px-2 py-2 text-right">W-L</th>
                  <th className="px-5 py-2 text-right" title="Points for">PF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {rows.map(row => {
                  const you = row.teamId === selectedTeamId;
                  return (
                    <tr key={row.id} className={you ? "bg-primary/[0.06]" : ""}>
                      <td className="px-5 py-2.5">
                        <span className="flex items-center gap-2">
                          <span className="w-5 shrink-0 tabular-nums text-muted-foreground">{place(row.teamId) ?? "–"}</span>
                          <span className="min-w-0 max-w-[8rem] truncate font-medium text-foreground xl:max-w-[10rem]">{row.teamName}</span>
                          {you && <YouBadge />}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-foreground">{formatRecord(row)}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums text-muted-foreground">{row.pointsFor != null ? row.pointsFor.toFixed(0) : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-6 text-sm text-muted-foreground">No standings yet.</p>
        )}
      </Panel>
    </div>
    <TeamValueBars overview={overview} />
    <TeamValueTable overview={overview} />
    <RankOverTime overview={overview} />
    </div>
  );
}
