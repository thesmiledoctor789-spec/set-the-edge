import { useState } from "react";
import type { LeagueOverview, LeagueOverviewMatchup, LeagueOverviewMatchupParticipant } from "@workspace/api-client-react";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Panel, PillSelect, TabHeader, YouBadge, selectedTeamIdOf } from "./LeagueUi";

const points = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? "-" : value.toFixed(2));

function isFinal(matchup: LeagueOverviewMatchup) {
  const effective = matchup.effectiveFinalization;
  return effective
    ? effective.completionState === "COMPLETE" && effective.structurallyValid && effective.sameSeason
    : matchup.completionState === "COMPLETE";
}

function Lineup({ participant }: { participant: LeagueOverviewMatchupParticipant }) {
  const lineup = participant.lineup ?? [];
  const starters = lineup.filter(player => player.lineupStatus === "STARTER");
  const bench = lineup.filter(player => player.lineupStatus !== "STARTER");
  if (lineup.length === 0) return <p className="text-sm text-muted-foreground">Lineup not available for this week.</p>;
  const rows = (players: typeof lineup, muted: boolean) => players.map((player, index) => (
    <li key={`${player.providerPlayerId}:${index}`} className={`flex items-center gap-3 py-1.5 text-sm ${muted ? "text-muted-foreground" : "text-foreground"}`}>
      <span className="w-8 shrink-0 text-[11px] font-semibold uppercase text-muted-foreground">{player.position || "-"}</span>
      <span className="min-w-0 flex-1 truncate">{player.displayName || "Unknown player"}</span>
      <span className="shrink-0 tabular-nums">{points(player.points)}</span>
    </li>
  ));
  return (
    <div className="min-w-0">
      <h4 className="mb-1 truncate text-sm font-semibold text-foreground">{participant.teamName || "Unknown team"}</h4>
      <ul className="divide-y divide-border/30">{rows(starters, false)}</ul>
      {bench.length > 0 && (
        <>
          <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Bench</p>
          <ul className="divide-y divide-border/30">{rows(bench, true)}</ul>
        </>
      )}
    </div>
  );
}

function MatchupCard({ matchup, overview, selectedTeamId }: { matchup: LeagueOverviewMatchup; overview: LeagueOverview; selectedTeamId: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const final = isFinal(matchup) && matchup.participants.length === 2;
  const scores = matchup.participants.map(participant => participant.score);
  const scored = scores.every(score => score != null && Number.isFinite(score));
  const own = !!selectedTeamId && matchup.participants.some(participant => participant.teamId === selectedTeamId);
  const hasScores = scores.some(score => score != null && score > 0);
  const detailsId = `details-${matchup.id}`;
  const outcome = (index: number) => {
    if (!final || !scored) return null;
    const mine = scores[index]!;
    const theirs = scores[1 - index]!;
    return mine === theirs ? "T" : mine > theirs ? "W" : "L";
  };

  return (
    <Panel className={`overflow-hidden ${own ? "border-primary/60 ring-1 ring-primary/20" : ""}`}>
      <article data-testid={`matchup-${matchup.id}`}>
        <button type="button" data-testid={`expand-matchup-${matchup.id}`} aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => setExpanded(!expanded)}
          className="block w-full px-5 py-4 text-left transition-colors hover:bg-muted/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
          <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
            <span className={final ? "text-muted-foreground" : hasScores ? "text-primary" : "text-muted-foreground"}>
              {final ? "Final" : hasScores ? "In progress" : "Upcoming"}
            </span>
            <ChevronDown aria-hidden="true" className={`h-4 w-4 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
          </div>
          {matchup.participants.map((participant, index) => {
            const result = outcome(index);
            const name = overview.teams.find(team => team.id === participant.teamId)?.name || participant.teamName || "Unknown team";
            return (
              <div key={`${participant.teamId ?? participant.providerTeamId}:${index}`} className="flex items-center gap-3 py-1.5">
                <span className={`flex min-w-0 flex-1 items-center gap-2 ${result === "L" ? "text-muted-foreground" : "text-foreground"} ${result === "W" ? "font-bold" : "font-medium"}`}>
                  <span className="truncate">{name}</span>
                  {participant.teamId === selectedTeamId && <YouBadge />}
                </span>
                {result && <span className="sr-only">{result === "W" ? "Winner" : result === "L" ? "Loser" : "Tie"}</span>}
                <span className={`shrink-0 font-display text-xl tabular-nums ${result === "W" ? "font-black text-foreground" : result === "L" ? "font-semibold text-muted-foreground" : "font-bold text-foreground"}`}>
                  {final || hasScores ? points(participant.score) : "-"}
                </span>
              </div>
            );
          })}
          {matchup.participants.length < 2 && <p className="py-1.5 text-sm text-muted-foreground">Opponent not available</p>}
        </button>
        {expanded && (
          <div id={detailsId} className="grid gap-6 border-t border-border/50 bg-muted/10 px-5 py-4 sm:grid-cols-2">
            {matchup.participants.map((participant, index) => <Lineup key={`${participant.teamId}:${index}`} participant={participant} />)}
          </div>
        )}
      </article>
    </Panel>
  );
}

export function LeagueMatchupsTab({ overview }: { overview: LeagueOverview }) {
  const { matchups, observedWeek, league } = overview;
  const weeks = [...new Set((matchups ?? []).map(matchup => matchup.week).filter(week => Number.isInteger(week) && week > 0))].sort((a, b) => a - b);
  const defaultWeek = observedWeek != null && weeks.includes(observedWeek) ? observedWeek : weeks.at(-1);
  const [choice, setChoice] = useState<{ leagueId: string; week: number } | null>(null);
  const selectedWeek = choice?.leagueId === league.id && weeks.includes(choice.week) ? choice.week : defaultWeek;
  const selectedTeamId = selectedTeamIdOf(overview);

  if (!weeks.length) {
    return <EmptyState icon={<Calendar className="h-5 w-5" />} title="No matchups yet">Sync the league once the season starts and they'll show up here.</EmptyState>;
  }

  const index = weeks.indexOf(selectedWeek!);
  const selectWeek = (week: number) => setChoice({ leagueId: league.id, week });
  const visible = matchups.filter(matchup => matchup.week === selectedWeek);
  const mine = (matchup: LeagueOverviewMatchup) => !!selectedTeamId && matchup.participants.some(participant => participant.teamId === selectedTeamId);
  const ordered = [...visible.filter(mine), ...visible.filter(matchup => !mine(matchup))];

  return (
    <div className="space-y-6">
      <TabHeader
        title="Matchups"
        subtitle={`Week ${selectedWeek}${selectedWeek === observedWeek ? " · This week" : ""}`}
        actions={<>
          <Button variant="outline" size="icon" className="h-9 w-9 rounded-full" aria-label="Previous week" disabled={index <= 0} onClick={() => selectWeek(weeks[index - 1]!)}><ChevronLeft className="h-4 w-4" /></Button>
          <PillSelect label="Fantasy week" testId="select-matchup-week" value={String(selectedWeek)} onChange={value => selectWeek(Number(value))}>
            {weeks.map(week => <option key={week} value={week}>Week {week}{week === observedWeek ? " · Now" : ""}</option>)}
          </PillSelect>
          <Button variant="outline" size="icon" className="h-9 w-9 rounded-full" aria-label="Next week" disabled={index < 0 || index >= weeks.length - 1} onClick={() => selectWeek(weeks[index + 1]!)}><ChevronRight className="h-4 w-4" /></Button>
        </>}
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {ordered.map(matchup => <MatchupCard key={`${league.id}:${matchup.id}`} matchup={matchup} overview={overview} selectedTeamId={selectedTeamId} />)}
      </div>
    </div>
  );
}
