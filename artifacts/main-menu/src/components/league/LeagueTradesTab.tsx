import React, { useState, useEffect, useRef } from "react";
import { ChevronDown, ArrowRightLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { LeaguePlayerValue, StatsGuyCredit } from "./LeaguePlayerValue";
import { UpgradePrompt, useEntitlements } from "@workspace/access";
import { useAuth } from "@clerk/react";
import { useEvaluateLeagueTrade, useGetBackgroundLeagueSync, getGetBackgroundLeagueSyncQueryKey, type BackgroundSyncResponse, type LeagueTradeEvaluation, type LeagueTradeEvaluationTeam } from "@workspace/api-client-react";
import { userQueryKey } from "@/lib/query-keys";
import type { 
  LeagueOverview, 
  LeagueTradeHistory, 
  LeagueTrade, 
  LeagueTradeAsset,
  LeagueOverviewRosterPlayer
} from "@workspace/api-client-react";

export function TradeCalculator({ overview }: { overview: LeagueOverview }) {
  const { userId, isLoaded } = useAuth();
  const { data: backgroundStatus } = useGetBackgroundLeagueSync({
    query: {
      enabled: isLoaded && !!userId,
      queryKey: userQueryKey(userId, getGetBackgroundLeagueSyncQueryKey()),
    },
  });
  const globalMarket = backgroundStatus?.market as (BackgroundSyncResponse["market"] & { snapshotId?: string | null }) | undefined;
  const [teamAId, setTeamAId] = useState("");
  const [teamBId, setTeamBId] = useState("");
  const [teamASearch, setTeamASearch] = useState("");
  const [teamBSearch, setTeamBSearch] = useState("");
  const [teamAGives, setTeamAGives] = useState<string[]>([]);
  const [teamBGives, setTeamBGives] = useState<string[]>([]);
  const evaluation = useEvaluateLeagueTrade();
  const { mutateAsync } = evaluation;
  const [response, setResponse] = useState<{
    key: string; data?: LeagueTradeEvaluation; error?: string; pending?: boolean;
  } | null>(null);
  const generationRef = useRef(0);
  const retryingRef = useRef(false);
  const rosterSnapshot = JSON.stringify({
    settings: overview.league.settings,
    rosters: overview.rosters.map(roster => ({
      teamId: roster.teamId, snapshotId: roster.snapshotId, capturedAt: roster.capturedAt,
      players: roster.players.map(p => ({
        id: p.id, canonicalPlayerId: p.canonicalPlayerId, rosterStatus: p.rosterStatus,
        lineupStatus: p.lineupStatus, eligiblePositions: p.eligiblePositions,
        marketValue: p.marketValue, providerMarketValue: p.providerMarketValue,
        draftIquMarketValue: p.draftIquMarketValue, marketValueStatus: p.marketValueStatus,
        marketValueValuesAsOf: p.marketValueValuesAsOf,
      })),
    })),
  });
  const selectionKey = JSON.stringify([overview.league.id, rosterSnapshot, globalMarket?.snapshotId ?? globalMarket?.lastSuccessfulAt, teamAId, teamBId, teamAGives, teamBGives]);
  const currentKeyRef = useRef(selectionKey);
  currentKeyRef.current = selectionKey;
  const visible = response?.key === selectionKey ? response : null;
  const available = (teamId: string, ids: string[]) => ids.filter(id =>
    !overview.rosters.find(r => r.teamId === teamId)?.players.some(p =>
      p.canonicalPlayerId === id && (p.rosterStatus === "STARTER" || p.rosterStatus === "BENCH")));
  const missingA = available(teamAId, teamAGives);
  const missingB = available(teamBId, teamBGives);
  const missing = missingA.length > 0 || missingB.length > 0 ||
    (!!teamAId && !overview.teams.some(t => t.id === teamAId)) ||
    (!!teamBId && !overview.teams.some(t => t.id === teamBId));
  const ready = !!teamAId && !!teamBId && teamAGives.length > 0 && teamBGives.length > 0 && !missing;
  useEffect(() => {
    const generation = ++generationRef.current;
    retryingRef.current = false;
    if (!ready) return () => { generationRef.current++; };
    const timer = window.setTimeout(() => {
      setResponse({ key: selectionKey, pending: true });
      void mutateAsync({ leagueId: overview.league.id,
        data: { teamAId, teamBId, teamAGives, teamBGives } })
        .then(data => {
          if (generationRef.current === generation && currentKeyRef.current === selectionKey)
            setResponse({ key: selectionKey, data });
        })
        .catch(error => {
          if (generationRef.current === generation && currentKeyRef.current === selectionKey)
            setResponse({ key: selectionKey, error: error instanceof Error ? error.message : "Trade evaluation failed. Try again." });
        });
    }, 300);
    return () => { window.clearTimeout(timer); generationRef.current++; };
  }, [selectionKey, ready, teamAId, teamBId, teamAGives, teamBGives, overview.league.id, mutateAsync]);
  const teams = overview.teams.filter(team => overview.rosters.some(roster => roster.teamId === team.id));
  const roster = (id: string) => overview.rosters.find(r => r.teamId === id)?.players.filter(p =>
    p.rosterStatus === "STARTER" || p.rosterStatus === "BENCH") ?? [];
  const add = (id: string, side: "A" | "B") => {
    if (!id) return;
    if (side === "A") setTeamAGives(current => current.includes(id) ? current : [...current, id]);
    else setTeamBGives(current => current.includes(id) ? current : [...current, id]);
  };
  const changeTeam = (side: "A" | "B", id: string) => {
    if (side === "A") { setTeamAId(id); setTeamAGives([]); setTeamASearch(""); }
    else { setTeamBId(id); setTeamBGives([]); setTeamBSearch(""); }
  };
  const teamName = (id: string) => teams.find(t => t.id === id)?.name ?? "Team";
  const format = (n: number | null) => n == null ? "Unavailable" : `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
  const summary = (team: LeagueTradeEvaluationTeam, name: string) => (
    <section className="rounded-xl border border-border/60 bg-card p-4 space-y-3" key={team.teamId}>
      <h4 className="font-bold">{name}</h4>
      {(["gives", "gets"] as const).map(key => (
        <div key={key}>
          <h5 className="text-xs font-semibold uppercase text-muted-foreground">{name} {key === "gives" ? "gives" : "gets"}</h5>
          {team[key].map(p => <p key={p.id} className="text-sm py-1">
            {p.name} · {p.position} · {p.value == null ? "Adapted value unavailable" : `League IQ adapted value $${p.value.toLocaleString()}`}
            {" · "}{p.tier == null ? "Tier unavailable" : `Tier ${p.tier}`}
            {" · "}{p.overallRank == null ? "Rank unavailable" : `Snapshot overall quote rank #${p.overallRank}`}
            {p.positionRank == null ? "" : ` · Market ${p.position} #${p.positionRank}`}
          </p>)}
        </div>
      ))}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm border-t pt-3">
        <p>Adapted value sent<br /><strong>{team.valueSent == null ? "Unavailable" : `$${team.valueSent.toLocaleString()}`}</strong></p>
        <p>Adapted value received<br /><strong>{team.valueReceived == null ? "Unavailable" : `$${team.valueReceived.toLocaleString()}`}</strong></p>
        <p>Raw net (value units)<br /><strong>{format(team.raw)}</strong></p>
        <p>League IQ roster-fit adjustment (value units)<br /><strong>{format(team.rosterFit)}</strong></p>
        <p>Weighted impact (value units)<br /><strong>{format(team.overall)}</strong></p>
      </div>
      <p className="text-sm font-semibold">{team.impact}</p>
      {team.explanations.map((reason, index) => <p key={index} className="text-xs text-muted-foreground">{reason}</p>)}
    </section>
  );
  return (
    <section className="rounded-xl border border-border/60 bg-muted/10 p-4 sm:p-6 space-y-5" data-testid="trade-calculator">
      <div>
        <h2 className="text-xl font-bold">Trade Calculator</h2>
        <p className="text-sm text-muted-foreground">Compare a proposed trade using Stats Guy Fantasy as the sole market-value source. League IQ adapts those values to league settings and adds roster context; it is not a second market feed.</p>
        <p className="text-xs text-muted-foreground">STARTER and BENCH show each player's observed roster role, not the calculator's modeled optimal starters.</p>
        <p className="text-xs text-muted-foreground">Absent selected-format player quotes are non-factors ($0 only in League IQ calculations, not Stats Guy $0 quotes). Tiers are unavailable without tiers linked to this league's market snapshot.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["A", "B"] as const).map(side => {
          const selected = side === "A" ? teamAId : teamBId;
          const picked = side === "A" ? teamAGives : teamBGives;
          const setPicked = side === "A" ? setTeamAGives : setTeamBGives;
          const players = roster(selected);
          const search = side === "A" ? teamASearch : teamBSearch;
          const setSearch = side === "A" ? setTeamASearch : setTeamBSearch;
          const query = search.trim().toLocaleLowerCase();
          const positionQuery = ["qb", "rb", "wr", "te", "k", "def", "dst", "def/dst"].includes(query);
           const matches = players.filter(p =>
             (!p.canonicalPlayerId || !picked.includes(p.canonicalPlayerId)) &&
            (positionQuery
              ? (query === "def/dst"
                ? ["def", "dst"].includes(p.position?.toLocaleLowerCase() ?? "")
                : p.position?.toLocaleLowerCase() === query)
              : `${p.displayName ?? p.canonicalPlayerId} ${p.position ?? ""}`.toLocaleLowerCase().includes(query)));
          return <div key={side} className="rounded-lg border bg-card p-4 space-y-3">
            <label htmlFor={`trade-team-${side}`} className="block text-sm font-semibold">Team {side}</label>
            <select id={`trade-team-${side}`} aria-label={`Select Team ${side}`} value={selected}
              onChange={e => changeTeam(side, e.target.value)} className="w-full rounded-md border bg-background p-2 text-sm">
              <option value="">Select a team</option>
              {teams.filter(t => t.id !== (side === "A" ? teamBId : teamAId)).map(t =>
                <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <label htmlFor={`trade-search-${side}`} className="block text-xs font-semibold">Search Team {side} players</label>
            <input id={`trade-search-${side}`} type="search" value={search} disabled={!selected}
              onChange={e => setSearch(e.target.value)} placeholder="Search name or position"
              className="w-full rounded-md border bg-background p-2 text-sm" />
            <label htmlFor={`trade-player-${side}`} className="block text-xs font-semibold">Team {side} sends</label>
            <select id={`trade-player-${side}`} aria-label={`Add Team ${side} outgoing player`} value=""
              disabled={!selected || picked.length >= 12} onChange={e => add(e.target.value, side)}
              className="w-full rounded-md border bg-background p-2 text-sm">
              <option value="">Add a player</option>
               {matches.map(p =>
                 <option key={p.id} value={p.canonicalPlayerId ?? `unavailable:${p.id}`} disabled={!p.canonicalPlayerId}>
                   {p.displayName ?? p.providerPlayerId ?? "Unresolved player"} · {p.position ?? "?"} · {p.rosterStatus}
                   {!p.canonicalPlayerId ? " · Identity unavailable (no canonical player association)" : ""}
                 </option>)}
            </select>
            {selected && search.trim() && matches.length === 0 && <p className="text-xs text-muted-foreground">No available roster players match.</p>}
            {picked.map(id => {
              const player = players.find(p => p.canonicalPlayerId === id);
              return <div key={id} className="flex justify-between gap-2 text-sm">
                 <span>{player?.displayName ?? id} · {player?.position ?? "?"} · {player?.rosterStatus ?? "Role unavailable"} · League IQ adapted value (Stats Guy-based): {player?.marketValueStatus === "NON_FACTOR" && player.draftIquMarketValue === 0 ? "Non-factor · $0 (not a provider quote)" : player?.draftIquMarketValue == null ? "Unavailable" : `$${player.draftIquMarketValue.toLocaleString()}`}{!player ? " · No longer on this roster" : !player.canonicalPlayerId ? " · Identity unavailable" : ""}</span>
                <button type="button" aria-label={`Remove ${player?.displayName ?? id}`} className="text-primary underline"
                  onClick={() => setPicked(current => current.filter(p => p !== id))}>Remove</button>
              </div>;
            })}
          </div>;
        })}
      </div>
      {missing && <p role="alert" data-testid="warning-trade-removed-assets" className="text-sm text-warning">
        A selected team or player is no longer on its original roster after the latest sync. Your selections are preserved; remove unavailable assets or select a different team to evaluate this trade.
      </p>}
      {ready && (!visible || visible.pending) && <p role="status" className="text-sm text-muted-foreground">Evaluating trade…</p>}
      {visible?.error && <div role="alert" className="text-sm text-destructive">{visible.error}
        <button type="button" className="ml-2 underline" onClick={() => {
          // Retry is exclusively available after failure; the debounce for
          // this selection has already completed, so it cannot double-submit.
          if (retryingRef.current) return;
          retryingRef.current = true;
          const generation = ++generationRef.current;
          setResponse({ key: selectionKey, pending: true });
          void mutateAsync({ leagueId: overview.league.id,
            data: { teamAId, teamBId, teamAGives, teamBGives } }).then(data => {
              if (generationRef.current === generation && currentKeyRef.current === selectionKey) {
                retryingRef.current = false;
                setResponse({ key: selectionKey, data });
              }
            }).catch(error => {
              if (generationRef.current === generation && currentKeyRef.current === selectionKey) {
                retryingRef.current = false;
                setResponse({ key: selectionKey, error: error instanceof Error ? error.message : "Trade evaluation failed. Try again." });
              }
            });
        }}>Retry</button>
      </div>}
      {visible?.data && <div className="space-y-4" aria-live="polite">
        <p className="text-xs text-muted-foreground">Based on {visible.data.source.provider} selected-format market snapshot
          {visible.data.source.providerValueAsOf ? ` as of ${new Date(visible.data.source.providerValueAsOf).toLocaleString()}` : " (date unavailable)"}.
          Raw {Math.round(visible.data.weights.raw * 100)}% · Roster fit {Math.round(visible.data.weights.fit * 100)}%.
          {visible.data.source.isStale ? " Snapshot is stale." : ""}
        </p>
        <p className="text-xs text-muted-foreground">League IQ adapted values and both impact components use this same Stats Guy-based value scale. Roster fit adjusts for legal starting slots and estimated replacement values from the compatible market pool, not confirmed free-agent availability. These are value units, not projected fantasy points or a second provider quote.</p>
        <p className="text-xs text-muted-foreground">
          {visible.data.source.teamCount}-team · {visible.data.source.scoringFormat} ({visible.data.source.pprValue ?? "unknown"} PPR) ·
          {" "}{visible.data.source.benchSpots} bench spots · TE premium {visible.data.source.tePremium ?? "unavailable"}.
          Starting and FLEX/Superflex slots come from the league's saved roster configuration.
        </p>
        {visible.data.warnings.map((warning, i) => <p key={i} role="status" className="text-xs text-warning">{warning}</p>)}
        <div className="grid gap-4 md:grid-cols-2">
          {summary(visible.data.teamA, teamName(visible.data.teamA.teamId))}
          {summary(visible.data.teamB, teamName(visible.data.teamB.teamId))}
        </div>
      </div>}
    </section>
  );
}

function PremiumAside() {
  const { isPremium, isFounder, isLoading, isSignedIn, entitlements } = useEntitlements();
  if (isLoading || (isSignedIn && !entitlements) || isPremium || isFounder) return null;
  return (
    <div className="mt-12" data-testid="trades-premium-entry">
      <UpgradePrompt
        variant="card"
        title="Advanced Trade Analysis — Coming Soon"
        description="Premium trade analysis is planned for a future release. The trade history and current player values shown above remain free."
        href="/premium"
        ctaLabel="View Premium plans"
      />
    </div>
  );
}

export function LeagueTradesTab({ overview }: { overview: LeagueOverview }) {
  const tradeHistory: LeagueTradeHistory = overview.tradeHistory;
  
  const [selectedTeam, setSelectedTeam] = useState<string>("ALL");
  const [selectedWeek, setSelectedWeek] = useState<string>("ALL");

  useEffect(() => {
    setSelectedTeam("ALL");
    setSelectedWeek("ALL");
  }, [overview.league.id]);

  const syncInfo = (
    <>
      {tradeHistory?.capturedAt && (
        <p>Trades snapshot captured: {new Date(tradeHistory.capturedAt).toLocaleString()}</p>
      )}
      <p>League last synced: {overview.league.sync?.lastSuccessfulSyncAt ? new Date(overview.league.sync.lastSuccessfulSyncAt).toLocaleString() : "Never"}.</p>
      {overview.league.sync?.isStale && <p role="status" className="text-warning">Stale league data.</p>}
      {overview.league.sync?.lastAttempt?.status === "FAILED" && <p role="alert" className="text-destructive">Latest sync failed. Showing the last accepted trade snapshot, if available.</p>}
    </>
  );

  if (!tradeHistory || tradeHistory.availability === 'UNAVAILABLE') {
    return (
      <div className="space-y-6">
      <TradeCalculator overview={overview} />
      <div className="bg-muted/20 border border-dashed rounded-xl p-10 text-center">
        <ArrowRightLeft className="h-9 w-9 mx-auto mb-3 text-muted-foreground" />
        <h3 className="font-semibold text-lg">No Trade History Available</h3>
        <p className="text-sm text-muted-foreground mt-2">
          Trade data is unavailable or has not been synchronized for this league.
        </p>
        <div className="mt-4 text-xs text-muted-foreground space-y-1">
          {syncInfo}
        </div>
      </div>
      </div>
    );
  }

  const trades = [...(tradeHistory.trades || [])].sort((a, b) => {
    const timeA = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
    const timeB = b.occurredAt ? new Date(b.occurredAt).getTime() : 0;
    return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
  });
  
  const weeks = [...new Set(trades.map(t => t.week).filter(w => w !== null))].sort((a, b) => b! - a!);

  const filteredTrades = trades.filter(t => {
    if (selectedWeek !== "ALL" && String(t.week) !== selectedWeek) return false;
    if (selectedTeam !== "ALL" && !t.teams.some(team => team.teamId === selectedTeam || team.providerTeamId === selectedTeam)) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <TradeCalculator overview={overview} />
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-border/50 pb-4">
        <div>
          <h2 className="text-xl font-bold">Trade History</h2>
          <p className="text-sm text-muted-foreground mt-1">
            {trades.length} trades recorded
          </p>
        </div>
        <div className="flex items-center gap-2">
           <select 
             value={selectedTeam} 
             onChange={e => setSelectedTeam(e.target.value)} 
             className="h-9 max-w-[140px] sm:max-w-xs bg-card border border-border rounded-md px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary truncate"
             data-testid="filter-team"
             aria-label="Filter by team"
           >
             <option value="ALL">All Teams</option>
             {overview.teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
           </select>
           <select
             value={selectedWeek}
             onChange={e => setSelectedWeek(e.target.value)}
             className="h-9 max-w-[140px] sm:max-w-[140px] bg-card border border-border rounded-md px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary truncate"
             data-testid="filter-week"
             aria-label="Filter by week"
           >
             <option value="ALL">All Weeks</option>
             {weeks.map(w => <option key={w} value={String(w)}>Week {w}</option>)}
           </select>
        </div>
      </header>

      <div className="text-xs text-muted-foreground space-y-1">
        <p>Current Stats Guy-based adapted values are shown, not historical trade-day values. Snapshot as of {tradeHistory.marketValueSnapshotFreshness?.providerValueAsOf ? new Date(tradeHistory.marketValueSnapshotFreshness.providerValueAsOf).toLocaleString() : "unknown"}.</p>
        {syncInfo}
      </div>

      {trades.length === 0 ? (
        <div className="bg-muted/10 border border-dashed rounded-xl p-8 text-center text-muted-foreground">
          No trades recorded for this league.
        </div>
      ) : filteredTrades.length === 0 ? (
        <div className="bg-muted/10 border border-dashed rounded-xl p-8 text-center text-muted-foreground">
          No trades found matching these filters.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTrades.map(trade => (
            <TradeCard key={trade.id} trade={trade} overview={overview} />
          ))}
        </div>
      )}

      <PremiumAside />
    </div>
  );
}

function TradeCard({ trade, overview }: { trade: LeagueTrade, overview: LeagueOverview }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = `trade-details-${trade.id}`;
  
  const userTeamId = overview.league.access?.selectedTeamId || overview.league.access?.selectedTeam?.id || null;
  const isOwnTrade = userTeamId && trade.teams.some(t => t.teamId === userTeamId);

  const parsedDate = trade.occurredAt ? new Date(trade.occurredAt) : null;
  const displayDate = parsedDate && Number.isFinite(parsedDate.getTime()) 
    ? parsedDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : "Unavailable";
  const displayTime = parsedDate && Number.isFinite(parsedDate.getTime())
    ? parsedDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })
    : "";

  const isComplete = trade.status?.toUpperCase() === "COMPLETE";

  return (
    <article data-testid={`trade-${trade.id}`} className={`min-w-0 rounded-xl border overflow-hidden bg-card ${isOwnTrade ? "border-primary/60 ring-1 ring-primary/10" : "border-border/60"}`}>
      <header className="px-4 py-2.5 bg-muted/20 border-b border-border/50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {trade.week != null ? <span className="font-semibold text-foreground">Week {trade.week}</span> : null}
          <span>{trade.week != null ? `· ${displayDate}` : displayDate}</span>
        </div>
        <div className="flex gap-2 items-center">
          {isOwnTrade && <Badge variant="outline" className="text-primary border-primary/40 text-[10px]">Your trade</Badge>}
          <span className={`text-[10px] uppercase font-semibold ${isComplete ? "text-muted-foreground" : "text-warning"}`}>
            {trade.status || "Status unavailable"}
          </span>
        </div>
      </header>

      <div className="p-4 flex flex-col gap-3">
        {trade.teams.map((team, idx) => (
          <div key={`${team.providerTeamId}:${idx}`} className="flex flex-col sm:flex-row sm:items-start gap-2">
            <span className="text-sm font-semibold sm:w-1/3 break-words pr-2">
              {team.teamName || overview.teams.find(t => t.id === team.teamId)?.name || `Team ${team.providerTeamId}`}
            </span>
            <div className="sm:w-2/3 flex flex-wrap gap-1">
              <span className="text-xs text-muted-foreground py-1 mr-1">{isComplete ? "Received:" : "Receiving assets:"}</span>
              {team.received.length === 0 ? (
                <span className="text-xs text-muted-foreground">No received assets recorded</span>
              ) : (
                team.received.map((asset, i) => (
                  <span key={i} className="inline-flex items-center text-xs px-2 py-1 bg-muted/40 border border-border/40 rounded-md truncate max-w-full">
                    {asset.kind === "DRAFT_PICK" 
                      ? `${asset.season || "Unknown season"} Round ${asset.round || "Unknown"} Pick${asset.originalTeamName || asset.originalProviderTeamId ? ` (${asset.originalTeamName || asset.originalProviderTeamId})` : ''}`
                      : asset.displayName || `Player ${asset.providerPlayerId || "unknown"}`
                    }
                  </span>
                ))
              )}
            </div>
          </div>
        ))}
      </div>
      
      {trade.warnings && trade.warnings.length > 0 && (
         <div className="px-4 pb-3">
           {trade.warnings.map((w, i) => (
             <p key={i} className="text-xs text-warning">{w}</p>
           ))}
         </div>
      )}

      <button 
        type="button" 
        aria-expanded={expanded} 
        aria-controls={detailsId} 
        onClick={() => setExpanded(!expanded)} 
        data-testid={`expand-trade-${trade.id}`}
        className="w-full flex justify-between items-center px-4 py-3 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/30 border-t border-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <span>{expanded ? "Hide" : "Show"} trade details</span><ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>

      {expanded && (
        <div id={detailsId} className="p-4 border-t border-border/50 bg-muted/5 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <StatsGuyCredit />
            <div className="text-right text-xs text-muted-foreground">
              <p>Transaction ID: {trade.id}</p>
              {displayDate !== "Unavailable" && (
                <p>{displayDate} {displayTime}</p>
              )}
            </div>
          </div>
          <div className={`grid grid-cols-1 ${trade.teams.length >= 3 ? "lg:grid-cols-3" : "lg:grid-cols-2"} gap-6`}>
            {trade.teams.map((team, idx) => (
              <section key={`${team.providerTeamId}:${idx}`} className="border border-border/50 rounded-lg bg-card overflow-hidden">
                <h4 className="px-3 py-2 text-sm font-bold bg-muted/30 border-b border-border/50">
                  {team.teamName || overview.teams.find(t => t.id === team.teamId)?.name || `Team ${team.providerTeamId}`}
                </h4>
                <div className="p-0">
                  <h5 className="px-3 py-1.5 text-[10px] uppercase font-bold tracking-wider text-muted-foreground border-b border-border/30 bg-muted/10">{isComplete ? "Received" : "Reported receiving assets"}</h5>
                  <div className="divide-y divide-border/30">
                    {team.received.length === 0 ? (
                      <p className="px-3 py-3 text-xs text-muted-foreground">No received assets recorded</p>
                    ) : (
                      team.received.map((asset, i) => <AssetRow key={i} asset={asset} />)
                    )}
                  </div>
                  
                  <h5 className="px-3 py-1.5 text-[10px] uppercase font-bold tracking-wider text-muted-foreground border-y border-border/30 bg-muted/10 mt-3">{isComplete ? "Sent" : "Reported sending assets"}</h5>
                  <div className="divide-y divide-border/30">
                    {team.sent.length === 0 ? (
                      <p className="px-3 py-3 text-xs text-muted-foreground">No sent assets recorded</p>
                    ) : (
                      team.sent.map((asset, i) => <AssetRow key={i} asset={asset} />)
                    )}
                  </div>
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

function AssetRow({ asset }: { asset: LeagueTradeAsset }) {
  if (asset.kind === "DRAFT_PICK") {
    return (
      <div className="px-3 py-2 flex items-start gap-3">
        <span className="text-[10px] font-semibold text-muted-foreground w-8 shrink-0 pt-1">PICK</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium break-words">{asset.season || "Unknown season"} Round {asset.round || "Unknown"} Pick</p>
          {(asset.originalTeamName || asset.originalProviderTeamId) && <p className="text-xs text-muted-foreground mt-0.5">Origin: {asset.originalTeamName || asset.originalProviderTeamId}</p>}
        </div>
      </div>
    );
  }

  const playerForValue: Pick<LeagueOverviewRosterPlayer, "marketValueStatus" | "providerMarketValue" | "draftIquMarketValue" | "marketValue"> = {
    marketValueStatus: asset.marketValueStatus,
    providerMarketValue: asset.providerMarketValue,
    draftIquMarketValue: asset.draftIquMarketValue,
    marketValue: asset.marketValue
  };

  return (
    <div className="px-3 py-2 flex items-start gap-3">
      <span className="text-[10px] font-semibold text-muted-foreground w-8 shrink-0 pt-1">{asset.position || "—"}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium break-words">
          {asset.displayName || `Unresolved player · ${asset.providerPlayerId || "unknown"}`}
        </p>
        <div className="text-xs mt-1 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
          <span className="text-muted-foreground">Current League IQ adapted value (Stats Guy-based):</span>
          <LeaguePlayerValue player={playerForValue} />
        </div>
        {!asset.canonicalPlayerId && <p className="text-[10px] text-warning mt-1">Player identity unresolved</p>}
      </div>
    </div>
  );
}
