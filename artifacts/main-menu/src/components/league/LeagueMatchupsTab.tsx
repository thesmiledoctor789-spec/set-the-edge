import { useState } from "react";
import type { LeagueOverview, LeagueOverviewMatchup, LeagueOverviewMatchupParticipant } from "@workspace/api-client-react";
import { ChevronDown, ChevronLeft, ChevronRight, Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LeaguePlayerValue, StatsGuyCredit } from "./LeaguePlayerValue";

const points = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : value.toFixed(2);

function WeeklyLineup({ participant, week }: { participant: LeagueOverviewMatchupParticipant; week: number }) {
  const lineup = participant.lineup;
  return <section className="min-w-0">
    <h4 className="font-semibold text-sm mb-1 break-words">{participant.teamName || "Unresolved team"}</h4>
    <p className="text-xs text-muted-foreground mb-3">Week {week} persisted lineup and player points</p>
    {!lineup?.length || participant.lineupSource !== "PERSISTED_MATCHUP" ? <p className="text-sm text-muted-foreground p-3 border border-dashed rounded-lg">Weekly lineup unavailable. The current roster is not a substitute for historical players or points.</p> :
      ["STARTER", "BENCH", "UNKNOWN"].map(status => {
        const players = lineup.filter(p => status === "UNKNOWN" ? !["STARTER", "BENCH"].includes(p.lineupStatus) : p.lineupStatus === status);
        if (status === "UNKNOWN" && players.length === 0) return null;
        return <section key={status} className="mb-3 border border-border/50 rounded-lg overflow-hidden">
          <h5 className="px-3 py-2 text-[11px] uppercase font-bold tracking-wider bg-muted/30">{status === "STARTER" ? "Starters" : status === "BENCH" ? "Bench" : "Lineup state unavailable"}</h5>
          {players.map((player, i) => <div key={`${player.providerPlayerId}:${i}`} className="px-3 py-2.5 border-t border-border/40 flex items-start gap-3">
            <span className="text-[10px] font-semibold text-muted-foreground w-8 shrink-0 pt-1">{player.position || "—"}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium break-words">{player.displayName || `Unresolved player · ${player.providerPlayerId}`}</p>
              <div className="text-xs mt-1"><LeaguePlayerValue player={player} /></div>
              {!player.canonicalPlayerId && <p className="text-[10px] text-warning">Player identity unresolved</p>}
            </div>
            <div className="shrink-0 text-right"><p className="font-mono tabular-nums text-sm">{points(player.points)}</p><p className="text-[10px] text-muted-foreground">PTS</p></div>
          </div>)}
          {players.length === 0 && <p className="p-3 text-xs text-muted-foreground">No persisted {status.toLowerCase()} players</p>}
        </section>;
      })}
  </section>;
}

function MatchupCard({ matchup, overview, selectedTeamId }: { matchup: LeagueOverviewMatchup; overview: LeagueOverview; selectedTeamId: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const teamIds = new Set(overview.teams.map(t => t.id));
  const ids = matchup.participants.map(p => p.teamId);
  const valid = ids.length === 2 && ids.every(id => id !== null && teamIds.has(id)) && new Set(ids).size === 2;
  const effective = matchup.effectiveFinalization;
  const finalized = valid && (effective ? effective.structurallyValid && effective.sameSeason && effective.completionState === "COMPLETE" : matchup.completionState === "COMPLETE" && String(matchup.season) === String(overview.league.season));
  const scored = matchup.participants.every(p => p.score != null && Number.isFinite(p.score));
  const own = !!selectedTeamId && ids.includes(selectedTeamId);
  const detailsId = `details-${matchup.id}`;
  const rawState = matchup.rawCompletionState ?? matchup.completionState;
  const outcome = (index: number) => {
    if (!finalized || !scored) return null;
    const a = matchup.participants[index]!.score!;
    const b = matchup.participants[1 - index]!.score!;
    return a === b ? "T" : a > b ? "W" : "L";
  };
  const valueDate = matchup.participants.flatMap(p => p.lineup ?? []).find(p => p.marketValueValuesAsOf)?.marketValueValuesAsOf;
  return <article data-testid={`matchup-${matchup.id}`} className={`min-w-0 rounded-xl border overflow-hidden bg-card ${own ? "border-primary/60 ring-1 ring-primary/10" : "border-border/60"}`}>
    <header className="px-4 py-2.5 bg-muted/20 border-b border-border/50 flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">Week {matchup.week} · Matchup {matchup.matchupId || "Unknown"}</span>
      <div className="flex gap-2 items-center">{own && <Badge variant="outline" className="text-primary border-primary/40 text-[10px]">Your matchup</Badge>}<span className={`text-[10px] uppercase font-semibold ${!valid ? "text-warning" : finalized ? "text-primary" : "text-muted-foreground"}`}>{!valid ? "Incomplete pairing" : finalized ? "Finalized · DraftIQu" : "Unfinalized"}</span></div>
    </header>
    <div className="divide-y divide-border/40">
      {matchup.participants.map((p, i) => {
        const result = outcome(i);
        return <div key={`${p.teamId || p.providerTeamId || "unknown"}:${i}`} className={`flex items-center gap-3 px-4 py-4 ${result === "W" ? "bg-primary/[0.035]" : ""}`}>
          <div className="min-w-0 flex-1"><p className="font-semibold text-sm break-words">{overview.teams.find(t => t.id === p.teamId)?.name || p.teamName || `Unresolved team ${p.providerTeamId || ""}`}</p>{p.teamId === selectedTeamId && <p className="text-[10px] text-primary uppercase font-bold mt-1">Your team</p>}</div>
          {result ? <Badge variant={result === "W" ? "default" : "outline"} className="text-[10px]" title={result === "W" ? "Winner" : result === "L" ? "Loser" : "Tie"}>{result}</Badge> : <span className="sr-only">Result undecided</span>}
          <span className="font-mono text-xl font-bold tabular-nums shrink-0">{points(p.score)}</span>
        </div>;
      })}
      {matchup.participants.length < 2 && <p className="px-4 py-3 text-sm text-warning">Opponent unavailable</p>}
    </div>
    {!valid && <p className="px-4 py-2 text-xs text-warning">Missing, duplicate, or unresolved teams. No result is assigned.</p>}
    <button type="button" data-testid={`expand-matchup-${matchup.id}`} aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)} className="w-full flex justify-between items-center px-4 py-3 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/30 border-t border-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
      <span>{expanded ? "Hide" : "Show"} matchup details</span><ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
    </button>
    {expanded && <div id={detailsId} className="p-4 border-t border-border/50 space-y-4">
      <p className="text-xs text-muted-foreground">Raw provider status: {rawState}. {finalized ? "Finalized under the existing DraftIQu rules; this is not a Sleeper completion flag." : "Not finalized under the available DraftIQu evidence. Scores alone do not establish a final result."}</p>
      {effective?.invalidReason && <p className="text-xs text-warning">{effective.invalidReason}</p>}
      <StatsGuyCredit />
      <p className="text-xs text-muted-foreground">Market values use the retained compatible snapshot, not historical week valuations. Provider values as of {valueDate && Number.isFinite(Date.parse(valueDate)) ? new Date(valueDate).toLocaleString() : "unavailable"}. Player points are persisted, not recalculated; adjusted team scores may differ from their sum.</p>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">{matchup.participants.map((participant, i) => <WeeklyLineup key={`${participant.teamId}:${i}`} participant={participant} week={matchup.week} />)}</div>
    </div>}
  </article>;
}

export function LeagueMatchupsTab({ overview }: { overview: LeagueOverview }) {
  const { matchups, observedWeek, league } = overview;
  const weeks = [...new Set((matchups ?? []).map(m => m.week).filter(w => Number.isInteger(w) && w > 0))].sort((a, b) => a - b);
  const defaultWeek = observedWeek != null && weeks.includes(observedWeek) ? observedWeek : weeks.at(-1);
  const [choice, setChoice] = useState<{ leagueId: string; week: number } | null>(null);
  const selectedWeek = choice?.leagueId === league.id && weeks.includes(choice.week) ? choice.week : defaultWeek;
  const selectedTeamId = league.access?.selectedTeamId || league.access?.selectedTeam?.id || null;
  if (!weeks.length) return <div className="bg-muted/20 border border-dashed rounded-xl p-10 text-center"><Calendar className="h-9 w-9 mx-auto mb-3 text-muted-foreground" /><h3 className="font-semibold text-lg">No Matchups Available</h3><p className="text-sm text-muted-foreground mt-2">No persisted fantasy weeks or matchups are available for this league.</p></div>;
  const index = weeks.indexOf(selectedWeek!);
  const selectWeek = (week: number) => setChoice({ leagueId: league.id, week });
  const visible = matchups.filter(m => m.week === selectedWeek);
  const own = visible.filter(m => selectedTeamId && m.participants.some(p => p.teamId === selectedTeamId));
  const others = visible.filter(m => !own.includes(m));
  return <div className="space-y-6">
    <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-border/50 pb-4">
      <div><h2 className="text-xl font-bold">Matchups</h2><p className="text-sm text-muted-foreground mt-1">Week {selectedWeek} · {selectedWeek === observedWeek ? "Current observed week" : observedWeek != null && selectedWeek! > observedWeek ? "Future persisted week" : "Saved weekly results"}</p></div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Previous week" disabled={index <= 0} onClick={() => selectWeek(weeks[index - 1]!)}><ChevronLeft className="w-4 h-4" /></Button>
        <select aria-label="Fantasy week" data-testid="select-matchup-week" value={selectedWeek} onChange={e => selectWeek(Number(e.target.value))} className="h-9 bg-card border border-border rounded-md px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary">{weeks.map(w => <option key={w} value={w}>Week {w}{w === observedWeek ? " · Current" : ""}</option>)}</select>
        <Button variant="outline" size="icon" aria-label="Next week" disabled={index < 0 || index >= weeks.length - 1} onClick={() => selectWeek(weeks[index + 1]!)}><ChevronRight className="w-4 h-4" /></Button>
        {observedWeek != null && weeks.includes(observedWeek) && <Button variant="ghost" size="sm" onClick={() => selectWeek(observedWeek)} disabled={selectedWeek === observedWeek}>Current</Button>}
      </div>
    </header>
    <div className="text-xs text-muted-foreground space-y-1">
      <p>League last synced: {league.sync?.lastSuccessfulSyncAt ? new Date(league.sync.lastSuccessfulSyncAt).toLocaleString() : "Never"}. Displayed scores come from persisted matchups.</p>
      {league.sync?.isStale && <p role="status" className="text-warning">Stale league data — results may not include the latest scoring updates.</p>}
      {league.sync?.lastAttempt?.status === "FAILED" && <p role="alert" className="text-destructive">Latest sync failed: {league.sync.lastAttempt.error || "No newer data was accepted."}</p>}
    </div>
    {own.length > 0 && <section className="space-y-3"><h3 className="text-xs text-primary font-bold uppercase tracking-wider">Your Matchup</h3>{own.map(matchup => <MatchupCard key={`${league.id}:${matchup.id}`} matchup={matchup} overview={overview} selectedTeamId={selectedTeamId} />)}</section>}
    <section className="space-y-3"><h3 className="text-xs text-muted-foreground font-bold uppercase tracking-wider">League Matchups</h3><div className="grid grid-cols-1 lg:grid-cols-2 gap-4">{others.map(matchup => <MatchupCard key={`${league.id}:${matchup.id}`} matchup={matchup} overview={overview} selectedTeamId={selectedTeamId} />)}</div></section>
  </div>;
}