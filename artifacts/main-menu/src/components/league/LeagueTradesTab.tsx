import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Download, Plus, X } from "lucide-react";
import { useEvaluateLeagueTrade, type LeagueTradeEvaluation, type LeagueTradeEvaluationTeam } from "@workspace/api-client-react";
import type { LeagueOverview, LeagueOverviewRosterPlayer, LeagueTrade, LeagueTradeAsset } from "@workspace/api-client-react";
import { money, playerValue } from "./LeaguePlayerValue";
import { ValuesSource } from "@/components/trade/ValuesSource";
import { downloadCanvasImage, drawTradeGraphic, slug } from "./trade-graphic";
import { PlayerAvatar, PlayerName, RankTag, useLeagueSource } from "./LeaguePlayers";
import { TradeReviewSummary, useTradeReviews, type TradeReviewResult } from "./TradeReview";
import { EmptyState, Panel, PillSelect, PremiumAside, TabHeader, YouBadge, selectedTeamIdOf, shortDate } from "./LeagueUi";

const MAX_PLAYERS_PER_SIDE = 12;
type Side = "A" | "B";

function assetLabel(asset: LeagueTradeAsset) {
  if (asset.kind === "DRAFT_PICK") return `${asset.season ?? ""} Round ${asset.round ?? "?"} pick`.trim();
  return asset.displayName || "Unknown player";
}

/** Who comes out ahead, in one line. */
function verdict(result: LeagueTradeEvaluation, nameOf: (id: string) => string) {
  const a = result.teamA.overall ?? result.teamA.raw;
  const b = result.teamB.overall ?? result.teamB.raw;
  if (a == null || b == null) return { title: "Not enough data to grade this trade", tone: "text-muted-foreground" };
  const size = Math.max(result.teamA.valueReceived ?? 0, result.teamB.valueReceived ?? 0, 1);
  if (Math.abs(a - b) / size < 0.08) return { title: "Fair trade", tone: "text-foreground" };
  const winner = a > b ? result.teamA : result.teamB;
  const edge = Math.abs(a - b) / size >= 0.3 ? "wins big" : "comes out ahead";
  return { title: `${nameOf(winner.teamId)} ${edge}`, tone: "text-primary" };
}

function ResultSide({ team, name }: { team: LeagueTradeEvaluationTeam; name: string }) {
  const net = team.valueReceived != null && team.valueSent != null ? team.valueReceived - team.valueSent : null;
  return (
    <div className="min-w-0 rounded-xl border border-border/50 bg-background/40 p-4">
      <h4 className="truncate font-semibold text-foreground">{name}</h4>
      <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Gets</p>
      <ul className="mt-1 space-y-1">
        {team.gets.map(player => (
          <li key={player.id} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-foreground">{player.name} <span className="text-xs text-muted-foreground">{player.position}</span></span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{money(player.value)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-baseline justify-between border-t border-border/40 pt-3 text-sm">
        <span className="text-muted-foreground">Value in / out</span>
        <span className="tabular-nums text-foreground">{money(team.valueReceived)} / {money(team.valueSent)}</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between text-sm">
        <span className="text-muted-foreground">Net</span>
        <span className={`font-display text-lg font-bold tabular-nums ${net == null ? "text-muted-foreground" : net >= 0 ? "text-emerald-500" : "text-rose-500"}`}>
          {net == null ? "-" : `${net >= 0 ? "+" : "−"}${money(Math.abs(net))}`}
        </span>
      </div>
    </div>
  );
}

export function TradeCalculator({ overview }: { overview: LeagueOverview }) {
  const [teamIds, setTeamIds] = useState<Record<Side, string>>({ A: selectedTeamIdOf(overview) ?? "", B: "" });
  const [gives, setGives] = useState<Record<Side, string[]>>({ A: [], B: [] });
  const [search, setSearch] = useState<Record<Side, string>>({ A: "", B: "" });
  const { mutateAsync } = useEvaluateLeagueTrade();
  const { source: rankingSetId, setSource: setRankingSetId } = useLeagueSource();
  const [response, setResponse] = useState<{ key: string; data?: LeagueTradeEvaluation; error?: string; pending?: boolean } | null>(null);
  const generationRef = useRef(0);

  const teams = overview.teams.filter(team => overview.rosters.some(roster => roster.teamId === team.id));
  const nameOf = (id: string) => teams.find(team => team.id === id)?.name ?? "Team";
  const rosterOf = (id: string): LeagueOverviewRosterPlayer[] =>
    (overview.rosters.find(roster => roster.teamId === id)?.players ?? [])
      .filter(player => player.rosterStatus === "STARTER" || player.rosterStatus === "BENCH")
      .sort((x, y) => (playerValue(y) ?? -1) - (playerValue(x) ?? -1));

  const stillThere = (side: Side) => {
    const ids = new Set(rosterOf(teamIds[side]).map(player => player.canonicalPlayerId));
    return gives[side].every(id => ids.has(id));
  };
  const missing = !stillThere("A") || !stillThere("B");
  const ready = !!teamIds.A && !!teamIds.B && gives.A.length > 0 && gives.B.length > 0 && !missing;
  const rosterStamp = overview.rosters.map(roster => `${roster.teamId}:${roster.snapshotId}`).join("|");
  const selectionKey = JSON.stringify([overview.league.id, rosterStamp, teamIds, gives, rankingSetId]);
  const currentKeyRef = useRef(selectionKey);
  currentKeyRef.current = selectionKey;
  const visible = response?.key === selectionKey ? response : null;

  const evaluate = (key: string) => {
    const generation = ++generationRef.current;
    setResponse({ key, pending: true });
    void mutateAsync({ leagueId: overview.league.id, data: { teamAId: teamIds.A, teamBId: teamIds.B, teamAGives: gives.A, teamBGives: gives.B, ...(rankingSetId ? { rankingSetId } : {}) } as Parameters<typeof mutateAsync>[0]["data"] })
      .then(data => {
        if (generationRef.current === generation && currentKeyRef.current === key) setResponse({ key, data });
      })
      .catch(() => {
        if (generationRef.current === generation && currentKeyRef.current === key) setResponse({ key, error: "Couldn't grade this trade. Try again." });
      });
  };

  useEffect(() => {
    if (!ready) { generationRef.current++; return; }
    const timer = window.setTimeout(() => evaluate(selectionKey), 250);
    return () => { window.clearTimeout(timer); generationRef.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey, ready]);

  const changeTeam = (side: Side, id: string) => {
    setTeamIds(current => ({ ...current, [side]: id }));
    setGives(current => ({ ...current, [side]: [] }));
    setSearch(current => ({ ...current, [side]: "" }));
  };
  const toggle = (side: Side, id: string) => setGives(current => {
    const picked = current[side];
    if (picked.includes(id)) return { ...current, [side]: picked.filter(other => other !== id) };
    if (picked.length >= MAX_PLAYERS_PER_SIDE) return current;
    return { ...current, [side]: [...picked, id] };
  });

  const result = visible?.data;
  const call = result ? verdict(result, nameOf) : null;

  /** Add a player and, if that side has no team yet, set it to his team. */
  const addFrom = (side: Side, teamId: string, playerId: string) => {
    if (teamIds[side] !== teamId) {
      setTeamIds(current => ({ ...current, [side]: teamId }));
      setGives(current => ({ ...current, [side]: [playerId] }));
      setSearch(current => ({ ...current, [side]: "" }));
    } else if (!gives[side].includes(playerId)) toggle(side, playerId);
  };
  const valueOfIds = (teamId: string, ids: string[]) => rosterOf(teamId).filter(player => ids.includes(player.canonicalPlayerId ?? "")).reduce((sum, player) => sum + (playerValue(player) ?? 0), 0);
  /**
   * Players who would even the trade out when one side is ahead by more than 10%. With both teams set
   * they come from the roster of the side giving less; with no second team, from any other roster.
   */
  const evenOut = (() => {
    const [a, b] = [valueOfIds(teamIds.A, gives.A), valueOfIds(teamIds.B, gives.B)];
    const bigger = Math.max(a, b);
    if (bigger <= 0 || Math.abs(a - b) / bigger <= 0.1) return null;
    const side: Side = a < b ? "A" : "B";       // the side giving less adds a player
    const gap = Math.abs(a - b);
    const pools = teamIds[side] ? [teamIds[side]] : teams.map(team => team.id).filter(id => id !== teamIds[side === "A" ? "B" : "A"]);
    const options = pools.flatMap(teamId => rosterOf(teamId).map(player => ({ player, teamId })))
      .filter(({ player }) => player.canonicalPlayerId && !gives[side].includes(player.canonicalPlayerId) && (playerValue(player) ?? 0) >= gap * 0.6 && (playerValue(player) ?? 0) <= gap * 1.3)
      .sort((x, y) => Math.abs((playerValue(x.player) ?? 0) - gap) - Math.abs((playerValue(y.player) ?? 0) - gap)).slice(0, 4);
    return options.length ? { side, gap, options } : null;
  })();

  return (
    <Panel className="p-5 sm:p-6" >
      <div data-testid="trade-calculator" className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold text-foreground">Trade Calculator</h3>
            <p className="text-sm text-muted-foreground">Pick two teams, tap the players each side gives up, and see who wins.</p>
          </div>
          <ValuesSource value={rankingSetId} onChange={setRankingSetId} />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {(["A", "B"] as const).map(side => {
            const other = side === "A" ? "B" : "A";
            const selected = teamIds[side];
            const players = rosterOf(selected);
            const query = search[side].trim().toLowerCase();
            const shown = players.filter(player => !query || `${player.displayName ?? ""} ${player.position ?? ""}`.toLowerCase().includes(query));
            const picked = gives[side];
            return (
              <div key={side} className="min-w-0 rounded-xl border border-border/50 bg-background/40 p-4">
                <label htmlFor={`trade-team-${side}`} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{side === "A" ? "Team one" : "Team two"}</label>
                <select id={`trade-team-${side}`} aria-label={`Select Team ${side}`} value={selected} onChange={event => changeTeam(side, event.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <option value="">Choose a team</option>
                  {teams.filter(team => team.id !== teamIds[other]).map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>

                {!selected && (() => {
                  const everyone = teams.filter(team => team.id !== teamIds[other]).flatMap(team => rosterOf(team.id).map(player => ({ player, team })))
                    .filter(({ player }) => player.canonicalPlayerId && (!query || `${player.displayName ?? ""} ${player.position ?? ""}`.toLowerCase().includes(query)))
                    .sort((x, y) => (playerValue(y.player) ?? -1) - (playerValue(x.player) ?? -1)).slice(0, 30);
                  return (
                    <>
                      <input type="search" aria-label={`Search any player for Team ${side}`} value={search[side]} placeholder="Or search any player"
                        onChange={event => setSearch(current => ({ ...current, [side]: event.target.value }))}
                        className="mt-3 h-9 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
                      <ul className="mt-2 max-h-64 divide-y divide-border/30 overflow-y-auto" data-testid={`trade-any-player-${side}`}>
                        {everyone.map(({ player, team }) => (
                          <li key={player.id}>
                            <button type="button" onClick={() => addFrom(side, team.id, player.canonicalPlayerId!)} className="flex w-full items-center gap-2 px-1 py-2 text-left text-sm hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
                              <PlayerAvatar player={player} size={24} />
                              <span className="min-w-0 flex-1 truncate"><span className="font-medium text-foreground">{player.displayName ?? "Unknown player"}</span> <span className="text-xs text-muted-foreground">{team.name}</span></span>
                              <RankTag player={player} />
                              <span className="w-14 shrink-0 text-right tabular-nums text-muted-foreground">{money(playerValue(player))}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  );
                })()}
                {selected && (
                  <>
                    <div className="mt-3 flex min-h-[2rem] flex-wrap gap-1.5" aria-label={`Team ${side} gives`}>
                      {picked.length === 0 && <span className="py-1 text-sm text-muted-foreground">Tap players below to add them.</span>}
                      {picked.map(id => {
                        const player = players.find(candidate => candidate.canonicalPlayerId === id);
                        return (
                          <button key={id} type="button" onClick={() => toggle(side, id)} aria-label={`Remove ${player?.displayName ?? "player"}`}
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${player ? "bg-primary/15 text-primary hover:bg-primary/25" : "bg-warning/15 text-warning"}`}>
                            {player && <PlayerAvatar player={player} size={20} />}{player?.displayName ?? "No longer on roster"} <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                    <input type="search" aria-label={`Search Team ${side} players`} value={search[side]} placeholder="Search players"
                      onChange={event => setSearch(current => ({ ...current, [side]: event.target.value }))}
                      className="mt-3 h-9 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
                    <ul className="mt-2 max-h-64 divide-y divide-border/30 overflow-y-auto">
                      {shown.map(player => {
                        const id = player.canonicalPlayerId;
                        const on = !!id && picked.includes(id);
                        return (
                          <li key={player.id}>
                            <button type="button" disabled={!id || (!on && picked.length >= MAX_PLAYERS_PER_SIDE)} aria-pressed={on}
                              onClick={() => id && toggle(side, id)}
                              className={`flex w-full items-center gap-3 px-1 py-2 text-left text-sm transition-colors hover:bg-muted/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:opacity-40 ${on ? "text-primary" : "text-foreground"}`}>
                              <span className="w-8 shrink-0 text-[11px] font-semibold uppercase text-muted-foreground">{player.position ?? "-"}</span>
                              <span className="min-w-0 flex-1 truncate font-medium">{player.displayName ?? "Unknown player"}</span>
                              <RankTag player={player} />
                              <span className="w-14 shrink-0 text-right tabular-nums text-muted-foreground">{money(playerValue(player))}</span>
                              {on ? <X className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Plus className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                            </button>
                          </li>
                        );
                      })}
                      {shown.length === 0 && <li className="py-3 text-sm text-muted-foreground">No players match.</li>}
                    </ul>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {evenOut && !missing && (
          <div className="rounded-xl border border-border/50 bg-background/40 p-4" data-testid="trade-even-out">
            <p className="text-sm font-semibold text-foreground">
              {teamIds[evenOut.side] ? `${nameOf(teamIds[evenOut.side])} is giving ${money(evenOut.gap)} less.` : `Worth about ${money(evenOut.gap)}:`} <span className="font-normal text-muted-foreground">Add one of these to even it out.</span>
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {evenOut.options.map(({ player, teamId }) => (
                <button key={player.id} type="button" onClick={() => addFrom(evenOut.side, teamId, player.canonicalPlayerId!)}
                  className="inline-flex items-center gap-2 rounded-full border border-border bg-card py-1 pl-1 pr-3 text-sm hover:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <PlayerAvatar player={player} size={24} />
                  <span className="font-medium text-foreground">{player.displayName}</span>
                  {!teamIds[evenOut.side] && <span className="text-xs text-muted-foreground">{nameOf(teamId)}</span>}
                  <RankTag player={player} />
                  <span className="tabular-nums text-muted-foreground">{money(playerValue(player))}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {missing && <p role="alert" data-testid="warning-trade-removed-assets" className="text-sm text-warning">A player you picked isn't on that roster anymore. Remove them to grade this trade.</p>}
        {ready && (!visible || visible.pending) && <p role="status" className="text-sm text-muted-foreground">Grading trade…</p>}
        {visible?.error && (
          <p role="alert" className="text-sm text-destructive">
            {visible.error} <button type="button" className="underline" onClick={() => evaluate(selectionKey)}>Retry</button>
          </p>
        )}
        {result && call && (
          <div aria-live="polite" className="space-y-4">
            <p className={`font-display text-2xl font-black ${call.tone}`} data-testid="trade-verdict">{call.title}</p>
            <div className="grid gap-4 md:grid-cols-2">
              <ResultSide team={result.teamA} name={nameOf(result.teamA.teamId)} />
              <ResultSide team={result.teamB} name={nameOf(result.teamB.teamId)} />
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

function TradeCard({ trade, overview, review }: { trade: LeagueTrade; overview: LeagueOverview; review?: TradeReviewResult }) {
  const userTeamId = selectedTeamIdOf(overview);
  const own = !!userTeamId && trade.teams.some(team => team.teamId === userTeamId);
  const complete = trade.status?.toUpperCase() === "COMPLETE";
  const when = [trade.week != null ? `Week ${trade.week}` : null, shortDate(trade.occurredAt)].filter(Boolean).join(" · ");
  const [graded, setGraded] = useState(true);
  const faab = (team: LeagueTrade["teams"][number]) => ({ received: Number((team as { faabReceived?: number }).faabReceived ?? 0) });
  const download = () => {
    // Value on the day of the trade when that day is on record, today's value otherwise.
    const reviewTeam = (teamId: string | null | undefined) => review?.teams.find(candidate => candidate.teamId === teamId);
    const historic = trade.teams.every(team => reviewTeam(team.teamId)?.valueThen != null);
    const sides = trade.teams.map(team => {
      const then = new Map((reviewTeam(team.teamId)?.players ?? []).map(player => [player.providerPlayerId, player.valueThen ?? null]));
      const players = team.received.filter(asset => asset.kind !== "DRAFT_PICK").map(asset => ({ name: assetLabel(asset), position: asset.position ?? null, value: historic ? then.get(asset.providerPlayerId ?? "") ?? null : playerValue(asset) }));
      const extras = [...team.received.filter(asset => asset.kind === "DRAFT_PICK").map(assetLabel), ...(faab(team).received ? [`$${faab(team).received} FAAB`] : [])];
      return { teamName: team.teamName || overview.teams.find(candidate => candidate.id === team.teamId)?.name || "Unknown team", players, extras, total: players.length && players.every(player => player.value != null) ? players.reduce((sum, player) => sum + (player.value ?? 0), 0) : players.length ? null : 0 };
    });
    void downloadCanvasImage(canvas => drawTradeGraphic(canvas, { leagueName: overview.league.name, when: when || "Trade", sides, grade: graded, valueLabel: historic ? "Market value when the trade was made" : "Market value today" }),
      `${slug(overview.league.name)}-trade-${trade.week != null ? `week-${trade.week}` : trade.id}.png`).catch(() => undefined);
  };
  return (
    <Panel className={`p-5 ${own ? "border-primary/60 ring-1 ring-primary/20" : ""}`}>
      <article data-testid={`trade-${trade.id}`}>
        <div className="mb-3 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <span>{when || "Trade"}</span>
          <span className="flex items-center gap-3">
            {!complete && <span className="text-warning">Pending</span>}
            {complete && (
              <>
                <label className="flex cursor-pointer items-center gap-1.5 normal-case tracking-normal"><input type="checkbox" checked={graded} onChange={event => setGraded(event.target.checked)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" data-testid={`trade-graphic-grade-${trade.id}`} />Grade</label>
                <button type="button" onClick={download} aria-label="Download trade graphic" title="Download graphic" data-testid={`trade-graphic-${trade.id}`} className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Download className="h-4 w-4" /></button>
              </>
            )}
          </span>
        </div>
        <div className={`grid gap-4 ${trade.teams.length >= 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
          {trade.teams.map((team, index) => (
            <div key={`${team.providerTeamId}:${index}`} className="min-w-0">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <span className="truncate">{team.teamName || overview.teams.find(candidate => candidate.id === team.teamId)?.name || "Unknown team"}</span>
                {team.teamId === userTeamId && <YouBadge />}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{complete ? "Got" : "Would get"}</p>
              <ul className="mt-1.5 space-y-1">
                {team.received.length === 0 && <li className="text-sm text-muted-foreground">Nothing</li>}
                {team.received.map((asset, assetIndex) => (
                  <li key={assetIndex} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2 text-foreground">
                      {asset.kind !== "DRAFT_PICK" && <PlayerAvatar player={asset} size={24} />}
                      <span className="min-w-0 truncate">{asset.kind === "DRAFT_PICK" ? assetLabel(asset) : <PlayerName player={asset} />}{asset.kind !== "DRAFT_PICK" && asset.position ? <span className="text-xs text-muted-foreground"> {asset.position}</span> : null}</span>
                      {asset.kind !== "DRAFT_PICK" && <RankTag player={asset} />}
                    </span>
                    {asset.kind !== "DRAFT_PICK" && <span className="shrink-0 tabular-nums text-muted-foreground">{money(playerValue(asset))}</span>}
                  </li>
                ))}
                {!!faab(team).received && <li className="flex items-baseline justify-between gap-3 text-sm"><span className="text-foreground">FAAB</span><span className="tabular-nums text-muted-foreground">${faab(team).received}</span></li>}
              </ul>
            </div>
          ))}
        </div>
        {complete && <TradeReviewSummary review={review} nameOf={(teamId, fallback) => overview.teams.find(candidate => candidate.id === teamId)?.name || fallback || "Unknown team"} />}
      </article>
    </Panel>
  );
}

export function LeagueTradesTab({ overview }: { overview: LeagueOverview }) {
  const reviews = useTradeReviews(overview.league.id);
  const [team, setTeam] = useState("ALL");
  const [week, setWeek] = useState("ALL");
  useEffect(() => { setTeam("ALL"); setWeek("ALL"); }, [overview.league.id]);

  const history = overview.tradeHistory;
  const time = (value: string | null | undefined) => {
    const parsed = value ? new Date(value).getTime() : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const trades = [...(history?.trades ?? [])].sort((a, b) => time(b.occurredAt) - time(a.occurredAt));
  const weeks = [...new Set(trades.map(trade => trade.week).filter((value): value is number => value != null))].sort((a, b) => b - a);
  const shown = trades.filter(trade =>
    (week === "ALL" || String(trade.week) === week) &&
    (team === "ALL" || trade.teams.some(side => side.teamId === team)));

  return (
    <div className="space-y-6">
      <TradeCalculator overview={overview} />
      <TabHeader
        title="Trade History"
        subtitle={trades.length === 1 ? "1 trade this season" : `${trades.length} trades this season`}
        actions={trades.length > 0 ? <>
          <PillSelect label="Filter by team" testId="filter-team" value={team} onChange={setTeam}>
            <option value="ALL">All teams</option>
            {overview.teams.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
          </PillSelect>
          <PillSelect label="Filter by week" testId="filter-week" value={week} onChange={setWeek}>
            <option value="ALL">All weeks</option>
            {weeks.map(value => <option key={value} value={String(value)}>Week {value}</option>)}
          </PillSelect>
        </> : undefined}
      />
      {trades.length === 0 ? (
        <EmptyState icon={<ArrowRightLeft className="h-5 w-5" />} title="No trades yet">When your league makes a trade, it'll show up here.</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState title="No trades match those filters" />
      ) : (
        <div className="space-y-3">{shown.map(trade => <TradeCard key={trade.id} trade={trade} overview={overview} review={reviews.get(trade.id)} />)}</div>
      )}
      <PremiumAside testId="trades-premium-entry" title="Advanced Trade Analysis - Coming Soon"
        description="Deeper trade analysis is planned for Premium. Everything on this page stays free." />
    </div>
  );
}
