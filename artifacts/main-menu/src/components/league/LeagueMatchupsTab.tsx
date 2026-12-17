import { useEffect, useState } from "react";
import { customFetch } from "@workspace/api-client-react";
import type { LeagueOverview, LeagueOverviewMatchup, LeagueOverviewMatchupParticipant } from "@workspace/api-client-react";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Panel, PillSelect, TabHeader, YouBadge, selectedTeamIdOf } from "./LeagueUi";
import { PlayerAvatar, PlayerName, TeamAvatar } from "./LeaguePlayers";
import { isFinalMatchup } from "./teamValues";

const points = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? "-" : value.toFixed(2));

const isFinal = (matchup: LeagueOverviewMatchup) => isFinalMatchup(matchup);

interface PreviewPlayer { providerPlayerId: string; displayName: string | null; position: string | null; projected: number | null; starter: boolean }
interface PreviewTeam { teamId: string; projected: number; players: PreviewPlayer[] }
interface PreviewMatchup { teams: [PreviewTeam, PreviewTeam]; winChance: number | null }
interface WeekPreview { week: number; source: "SIMS" | "SLEEPER" | null; matchups: PreviewMatchup[]; projections: Record<string, number> }
const LAST_WEEK = 17;

/** Projections for a week that is not final yet. Null while loading or when there are none. */
function useWeekPreview(leagueId: string, week: number | undefined, wanted: boolean): WeekPreview | null {
  const [state, setState] = useState<{ key: string; preview: WeekPreview } | null>(null);
  const key = `${leagueId}|${week}`;
  useEffect(() => {
    if (!wanted || !week) return;
    let current = true;
    void customFetch<WeekPreview>(`/api/leagues/${encodeURIComponent(leagueId)}/week-preview?week=${week}`, { method: "GET" })
      .then((preview) => { if (current && preview && Array.isArray(preview.matchups)) setState({ key, preview }); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [key, wanted, leagueId, week]);
  return wanted && state?.key === key ? state.preview : null;
}

/** A future week has no synced matchups yet: build them from the preview so the page reads the same. */
function matchupsFromPreview(preview: WeekPreview, overview: LeagueOverview): LeagueOverviewMatchup[] {
  return preview.matchups.map((matchup, index) => ({
    id: `preview-${preview.week}-${index}`, week: preview.week, matchupId: String(index), completionState: "UPCOMING",
    participants: matchup.teams.map((team) => ({
      teamId: team.teamId, providerTeamId: null, teamName: overview.teams.find((candidate) => candidate.id === team.teamId)?.name ?? null, points: null, customPoints: null, score: null,
      lineup: team.players.map((player) => ({ providerPlayerId: player.providerPlayerId, canonicalPlayerId: null, displayName: player.displayName, position: player.position, lineupStatus: player.starter ? "STARTER" : "BENCH", points: null })),
    })),
  })) as unknown as LeagueOverviewMatchup[];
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

/** The matchup in the middle of the page: score, win chance, and the two lineups head to head. */
function FocusMatchup({ matchup, overview, selectedTeamId, label, preview }: { matchup: LeagueOverviewMatchup; overview: LeagueOverview; selectedTeamId: string | null; label: string | null; preview: WeekPreview | null }) {
  const [left, right] = matchup.participants;
  if (!left || !right) return null;
  const final = isFinal(matchup);
  const nameOf = (side: LeagueOverviewMatchupParticipant) => overview.teams.find(team => team.id === side.teamId)?.name || side.teamName || "Unknown team";
  const pair = preview?.matchups.find((candidate) => candidate.teams.some((team) => team.teamId === left.teamId) && candidate.teams.some((team) => team.teamId === right.teamId));
  const projectedTeam = (side: LeagueOverviewMatchupParticipant) => pair?.teams.find((team) => team.teamId === side.teamId)?.projected ?? null;
  const chance = pair?.winChance == null ? null : pair.teams[0].teamId === left.teamId ? pair.winChance : 1 - pair.winChance;
  const leftPct = chance == null ? null : Math.round(chance * 100);
  const played = (left.score ?? 0) > 0 || (right.score ?? 0) > 0;
  /** A player's score once he has played; before that, his projection in a lighter tone. */
  const shown = (player: { providerPlayerId?: string | null; points?: number | null }) => {
    const projection = preview?.projections[player.providerPlayerId ?? ""];
    return !final && !(player.points ?? 0) && projection != null ? <span className="font-normal italic text-muted-foreground">{projection.toFixed(1)}</span> : points(player.points);
  };
  const starters = (side: LeagueOverviewMatchupParticipant) => (side.lineup ?? []).filter(player => player.lineupStatus === "STARTER");
  const bench = (side: LeagueOverviewMatchupParticipant) => (side.lineup ?? []).filter(player => player.lineupStatus !== "STARTER");
  const rows = (a: ReturnType<typeof starters>, b: ReturnType<typeof starters>, muted: boolean) => Array.from({ length: Math.max(a.length, b.length) }, (_, index) => {
    const [l, r] = [a[index], b[index]];
    const ahead = (mine?: number | null, theirs?: number | null) => !muted && mine != null && theirs != null && mine > theirs;
    return (
      <li key={index} className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 py-2 text-sm ${muted ? "text-muted-foreground" : "text-foreground"}`}>
        <span className="flex min-w-0 items-center gap-2">
          {l ? <><PlayerAvatar player={l} size={28} /><PlayerName player={l} className="min-w-0 flex-1 truncate" /><span className={`shrink-0 tabular-nums ${ahead(l.points, r?.points) ? "font-bold" : ""}`}>{shown(l)}</span></> : <span />}
        </span>
        <span className="w-9 text-center text-[10px] font-bold uppercase text-muted-foreground">{l?.position || r?.position || "-"}</span>
        <span className="flex min-w-0 items-center gap-2">
          {r ? <><span className={`shrink-0 tabular-nums ${ahead(r.points, l?.points) ? "font-bold" : ""}`}>{shown(r)}</span><PlayerName player={r} className="min-w-0 flex-1 truncate text-right" /><PlayerAvatar player={r} size={28} /></> : <span />}
        </span>
      </li>
    );
  });
  const hasLineups = starters(left).length + starters(right).length > 0;
  return (
    <Panel className="overflow-hidden">
      <div data-testid="focus-matchup" className="p-5 sm:p-6">
        <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-primary">{[label, final ? "Final" : null].filter(Boolean).join(" · ") || `Week ${matchup.week}`}</p>
        <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate font-display text-lg font-bold text-foreground"><TeamAvatar teamId={left.teamId} name={nameOf(left)} size={40} /><span className="truncate">{nameOf(left)}</span>{left.teamId === selectedTeamId && <YouBadge />}</p>
            <p className="font-display text-4xl font-black tabular-nums text-foreground">{played || final ? points(left.score) : projectedTeam(left)?.toFixed(1) ?? "-"}</p>
            {!final && projectedTeam(left) != null && <p className="text-xs text-muted-foreground">{played ? `Projected ${projectedTeam(left)!.toFixed(1)}` : "Projected"}</p>}
          </div>
          <span className="pb-2 text-xs font-semibold uppercase text-muted-foreground">vs</span>
          <div className="min-w-0 text-right">
            <p className="flex items-center justify-end gap-2 truncate font-display text-lg font-bold text-foreground">{right.teamId === selectedTeamId && <YouBadge />}<span className="truncate">{nameOf(right)}</span><TeamAvatar teamId={right.teamId} name={nameOf(right)} size={40} /></p>
            <p className="font-display text-4xl font-black tabular-nums text-foreground">{played || final ? points(right.score) : projectedTeam(right)?.toFixed(1) ?? "-"}</p>
            {!final && projectedTeam(right) != null && <p className="text-xs text-muted-foreground">{played ? `Projected ${projectedTeam(right)!.toFixed(1)}` : "Projected"}</p>}
          </div>
        </div>
        {leftPct != null && !final && (
          <div className="mt-4" data-testid="win-chance">
            <div className="flex h-2.5 overflow-hidden rounded-full bg-muted">
              <span className="bg-primary" style={{ width: `${leftPct}%` }} /><span className="flex-1 bg-[hsl(var(--brand-green))]" />
            </div>
            <p className="mt-1.5 flex justify-between text-xs font-semibold tabular-nums text-muted-foreground"><span>{leftPct}%</span><span>Win chance</span><span>{100 - leftPct}%</span></p>
          </div>
        )}
      </div>
      {hasLineups && (
        <div className="border-t border-border/50 px-5 py-3 sm:px-6">
          <ul className="divide-y divide-border/30">{rows(starters(left), starters(right), false)}</ul>
          {bench(left).length + bench(right).length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Bench</summary>
              <ul className="divide-y divide-border/30">{rows(bench(left), bench(right), true)}</ul>
            </details>
          )}
        </div>
      )}
    </Panel>
  );
}

function MatchupCard({ matchup, overview, selectedTeamId, onSelect, active, label }: { matchup: LeagueOverviewMatchup; overview: LeagueOverview; selectedTeamId: string | null; onSelect?: () => void; active?: boolean; label?: string | null }) {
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
    <Panel className={`overflow-hidden ${active ? "border-primary ring-2 ring-primary/30" : own ? "border-primary/60 ring-1 ring-primary/20" : ""}`}>
      <article data-testid={`matchup-${matchup.id}`}>
        <button type="button" data-testid={`expand-matchup-${matchup.id}`} aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => { setExpanded(!expanded); onSelect?.(); }}
          className="block w-full px-5 py-4 text-left transition-colors hover:bg-muted/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
          <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
            <span className="flex items-center gap-1.5">
              {label && <span className="text-primary">{label}</span>}
              {label && <span aria-hidden="true" className="text-muted-foreground">·</span>}
              <span className={final ? "text-muted-foreground" : hasScores ? "text-primary" : "text-muted-foreground"}>{final ? "Final" : hasScores ? "In progress" : "Upcoming"}</span>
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
          <div id={detailsId} className="grid gap-6 border-t border-border/50 bg-muted/10 px-5 py-4 sm:grid-cols-2 lg:hidden">
            {matchup.participants.map((participant, index) => <Lineup key={`${participant.teamId}:${index}`} participant={participant} />)}
          </div>
        )}
      </article>
    </Panel>
  );
}

export function LeagueMatchupsTab({ overview }: { overview: LeagueOverview }) {
  const { matchups, observedWeek, league } = overview;
  const synced = [...new Set((matchups ?? []).map(matchup => matchup.week).filter(week => Number.isInteger(week) && week > 0))].sort((a, b) => a - b);
  // Weeks still to come are offered too; their matchups and points come from projections.
  const weeks = synced.length ? [...synced, ...Array.from({ length: Math.max(0, LAST_WEEK - synced.at(-1)!) }, (_, index) => synced.at(-1)! + index + 1)] : synced;
  // A link such as /matchups?week=9 opens on that week.
  const linkedWeek = typeof window === "undefined" ? NaN : Number(new URLSearchParams(window.location.search).get("week"));
  const defaultWeek = weeks.includes(linkedWeek) ? linkedWeek : observedWeek != null && weeks.includes(observedWeek) ? observedWeek : synced.at(-1);
  const [choice, setChoice] = useState<{ leagueId: string; week: number } | null>(null);
  const selectedWeek = choice?.leagueId === league.id && weeks.includes(choice.week) ? choice.week : defaultWeek;
  const selectedTeamId = selectedTeamIdOf(overview);
  const [focusId, setFocusId] = useState<string | null>(null);
  const syncedThisWeek = (matchups ?? []).filter(matchup => matchup.week === selectedWeek);
  const preview = useWeekPreview(league.id, selectedWeek, !!selectedWeek && (syncedThisWeek.length === 0 || syncedThisWeek.some(matchup => !isFinal(matchup))));

  if (!weeks.length) {
    return <EmptyState icon={<Calendar className="h-5 w-5" />} title="No matchups yet">Sync the league once the season starts and they'll show up here.</EmptyState>;
  }

  const index = weeks.indexOf(selectedWeek!);
  const selectWeek = (week: number) => setChoice({ leagueId: league.id, week });
  const visible = syncedThisWeek.length ? syncedThisWeek : preview ? matchupsFromPreview(preview, overview) : [];
  const mine = (matchup: LeagueOverviewMatchup) => !!selectedTeamId && matchup.participants.some(participant => participant.teamId === selectedTeamId);
  // Matchup of the Week: the closest game among the others once scores are in.
  const closeness = (matchup: LeagueOverviewMatchup) => {
    const [a, b] = matchup.participants;
    if (!a || !b) return Number.POSITIVE_INFINITY;
    return (a.score ?? 0) > 0 || (b.score ?? 0) > 0 ? Math.abs((a.score ?? 0) - (b.score ?? 0)) : 1000;
  };
  const others = visible.filter(matchup => !mine(matchup));
  const spotlight = others.length > 1 ? [...others].sort((a, b) => closeness(a) - closeness(b))[0] : null;
  const ordered = [...visible.filter(mine), ...(spotlight ? [spotlight] : []), ...others.filter(matchup => matchup !== spotlight)];
  const labelOf = (matchup: LeagueOverviewMatchup) => (mine(matchup) ? "Your matchup" : matchup === spotlight ? "Matchup of the Week" : null);
  const focus = ordered.find(matchup => matchup.id === focusId) ?? ordered[0] ?? null;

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
      {visible.length === 0 && <Panel className="p-8 text-center text-sm text-muted-foreground">Projections for this week are not available yet.</Panel>}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {focus && <FocusMatchup key={`${league.id}:${focus.id}`} matchup={focus} overview={overview} selectedTeamId={selectedTeamId} label={labelOf(focus)} preview={preview} />}
        <div className="space-y-3" data-testid="week-matchups">
          {ordered.map(matchup => <MatchupCard key={`${league.id}:${matchup.id}`} matchup={matchup} overview={overview} selectedTeamId={selectedTeamId}
            active={matchup.id === focus?.id} label={labelOf(matchup)} onSelect={() => setFocusId(matchup.id)} />)}
        </div>
      </div>
    </div>
  );
}
