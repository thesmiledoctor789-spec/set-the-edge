import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { X, Activity, CalendarDays, LayoutDashboard, Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { getPositionColorClass } from "./PlayerRow";
import { PlayerHeadshot } from "./PlayerHeadshot";
import {
  useGetRankingPlayerHistory,
  getGetRankingPlayerHistoryQueryKey,
  useGetRankingPlayerHistoricalStats,
  getGetRankingPlayerHistoricalStatsQueryKey,
  type PlayerRawFantasyStats,
  type RankingSetEntry,
  type RankingTier,
} from "@workspace/api-client-react";

interface PlayerOverlayProps {
  setId: string;
  season: number;
  scoringFormat: string;
  openPlayerIds: string[];
  activePlayerId: string | null;
  onClosePlayer: (id: string) => void;
  onCloseAll: () => void;
  onSwitchPlayer: (id: string) => void;
  onAddPlayer?: (id: string) => void;
  entries: RankingSetEntry[];
  posRanks: Record<string, string>;
  compareMode: boolean;
  tiers: RankingTier[];
}

function PlayerHistoryChart({ setId, playerId }: { setId: string, playerId: string }) {
  const { data, isLoading, error } = useGetRankingPlayerHistory(setId, playerId, {
    query: {
      enabled: !!setId && !!playerId,
      queryKey: getGetRankingPlayerHistoryQueryKey(setId, playerId),
      staleTime: Infinity,
    }
  });

  if (isLoading) return <div className="p-4 text-sm text-muted-foreground animate-pulse">Loading history...</div>;
  if (error) return <div className="p-4 text-sm text-destructive">Failed to load history.</div>;
  
  const history = data?.history;
  if (!history || history.length === 0) {
    return <div className="p-4 text-sm text-muted-foreground">No publication history available for this player.</div>;
  }

  const ranks = history.map(h => h.overallRank);
  const minRank = Math.max(1, Math.min(...ranks) - 5);
  const maxRank = Math.max(...ranks) + 5;
  const range = Math.max(1, maxRank - minRank);
  
  const width = 800;
  const height = 300;
  
  const points = history.map((point, i) => {
    const x = history.length > 1 ? (i / (history.length - 1)) * width : width / 2;
    const y = ((point.overallRank - minRank) / range) * height;
    return { ...point, x, y };
  });

  return (
    <div className="flex flex-col gap-4 w-full overflow-x-auto pb-4">
      <div className="min-w-[500px] w-full mt-4">
        <svg viewBox={`-30 -20 ${width + 60} ${height + 40}`} className="w-full h-auto overflow-visible" aria-label="Ranking History Chart">
          {/* Y-axis labels */}
          <text x="-10" y="0" fontSize="12" fill="currentColor" opacity="0.5" textAnchor="end" dominantBaseline="middle">{minRank}</text>
          <text x="-10" y={height} fontSize="12" fill="currentColor" opacity="0.5" textAnchor="end" dominantBaseline="middle">{maxRank}</text>
          <line x1="0" y1="0" x2="0" y2={height} stroke="currentColor" strokeWidth="1" opacity="0.2" />
          <line x1="0" y1={height} x2={width} y2={height} stroke="currentColor" strokeWidth="1" opacity="0.2" />
          
          <polyline
            fill="none"
            stroke="hsl(var(--primary))"
            strokeWidth="3"
            points={points.map(p => `${p.x},${p.y}`).join(" ")}
          />
          {points.map((p, i) => (
            <g key={p.snapshotId} className="group cursor-pointer">
              <circle cx={p.x} cy={p.y} r="6" fill="hsl(var(--background))" stroke="hsl(var(--primary))" strokeWidth="2" className="group-hover:r-8 transition-all" />
              <text x={p.x} y={p.y - 15} fontSize="12" fill="currentColor" textAnchor="middle" className="opacity-0 group-hover:opacity-100 transition-opacity font-bold">
                {p.overallRank}
              </text>
              <text x={p.x} y={height + 20} fontSize="10" fill="currentColor" opacity="0.5" textAnchor="middle">
                {p.publicationDate}
              </text>
            </g>
          ))}
        </svg>
      </div>

      <div className="overflow-x-auto rounded-md border border-border mt-4">
        <table className="w-full text-sm text-left whitespace-nowrap">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Date (UTC)</th>
              <th className="px-4 py-2 font-medium text-right">Overall</th>
              <th className="px-4 py-2 font-medium text-right">Movement</th>
              <th className="px-4 py-2 font-medium text-right">Positional</th>
              <th className="px-4 py-2 font-medium">Tier</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {history.map((h) => (
              <tr key={h.snapshotId} className="hover:bg-muted/20">
                <td className="px-4 py-2 font-medium">{h.publicationDate}</td>
                <td className="px-4 py-2 text-right">{h.overallRank}</td>
                <td className="px-4 py-2 text-right">
                  {h.overallMovement === null ? "—" : (
                    <span className={h.overallMovement > 0 ? "text-emerald-500" : h.overallMovement < 0 ? "text-destructive" : "text-muted-foreground"}>
                      {h.overallMovement > 0 ? `+${h.overallMovement}` : h.overallMovement}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-right">{h.positionalRank}</td>
                <td className="px-4 py-2">
                  {h.tier ? (
                     <Badge variant="outline" style={{ borderColor: h.tier.color, color: h.tier.color }}>
                       {h.tier.name}
                     </Badge>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function statLine(parts: Array<[number | null, string]>): string {
  const available = parts.filter(([value]) => value !== null);
  return available.length
    ? available.map(([value, label]) => `${value} ${label}`).join(" · ")
    : "—";
}

function passingLine(stats: PlayerRawFantasyStats | null): string {
  if (!stats) return "—";
  return statLine([
    [stats.completions, "CMP"],
    [stats.passingAttempts, "ATT"],
    [stats.passingYards, "YD"],
    [stats.passingTouchdowns, "TD"],
    [stats.interceptions, "INT"],
  ]);
}

function rushingLine(stats: PlayerRawFantasyStats | null): string {
  if (!stats) return "—";
  return statLine([
    [stats.rushingAttempts, "ATT"],
    [stats.rushingYards, "YD"],
    [stats.rushingTouchdowns, "TD"],
  ]);
}

function receivingLine(stats: PlayerRawFantasyStats | null): string {
  if (!stats) return "—";
  return statLine([
    [stats.receptions, "REC"],
    [stats.receivingTargets, "TGT"],
    [stats.receivingYards, "YD"],
    [stats.receivingTouchdowns, "TD"],
  ]);
}

function fumbleLine(stats: PlayerRawFantasyStats | null): string {
  if (!stats) return "—";
  return statLine([[stats.fumbles, "FUM"], [stats.fumblesLost, "LOST"]]);
}

function gameDateLabel(date: string): string {
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime())) return "—";
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

function gameStatusLabel(status: string, detail: string): string {
  if (status === "UPCOMING") return "Upcoming";
  if (status === "IN_PROGRESS") return "In progress";
  if (status === "POSTPONED") return "Postponed";
  if (status === "CANCELLED") return "Cancelled";
  return detail || "Final";
}

function StatsUnavailable({
  kind,
  retry,
}: {
  kind: "Game Logs" | "Career Stats";
  retry?: () => void;
}) {
  const Icon = kind === "Game Logs" ? CalendarDays : Activity;
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border/50 bg-muted/20 p-8 text-center text-muted-foreground">
      <Icon className="h-8 w-8 opacity-50" />
      <p className="font-medium">{kind} Unavailable</p>
      <p className="text-xs">ESPN historical statistics are temporarily unavailable for this player.</p>
      {retry && (
        <Button type="button" variant="outline" size="sm" onClick={retry}>Retry</Button>
      )}
    </div>
  );
}

function PlayerDetailsContent({ 
  setId, season, scoringFormat, entry, posRank, tierName, compareMode,
}: { 
  setId: string, season: number, scoringFormat: string, entry: RankingSetEntry, posRank: string, tierName?: string, compareMode: boolean,
}) {
  type SectionId = "overview" | "logs" | "career" | "history";
  const sections: Array<{ id: SectionId; label: string; icon: typeof LayoutDashboard }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "logs", label: "Game Logs", icon: CalendarDays },
    { id: "career", label: "Career", icon: Activity },
  ];
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Record<SectionId, HTMLElement | null>>({
    overview: null,
    logs: null,
    career: null,
    history: null,
  });
  const scrollPositions = useRef<Record<string, number>>({});
  const activeSections = useRef<Record<string, SectionId>>({});
  const [activeSection, setActiveSection] = useState<SectionId>("overview");
  const activeSectionRef = useRef<SectionId>("overview");
  const selectedCareerSeasons = useRef<Record<string, number>>({});
  const [careerSelectionVersion, setCareerSelectionVersion] = useState(0);
  const positionClass = getPositionColorClass(entry.position);
  
  const userRank = typeof entry.rank === "number" && Number.isFinite(entry.rank) && !Number.isNaN(entry.rank) ? entry.rank : null;
  const mRank = entry.marketRank;
  const marketRank = typeof mRank === "number" && Number.isFinite(mRank) && !Number.isNaN(mRank) ? mRank : null;
  
  const diff = marketRank !== null && userRank !== null ? marketRank - userRank : null;
  const diffDisplay = diff === null ? "—" : diff === 0 ? "—" : diff > 0 ? `+${diff}` : `${diff}`;
  const diffColor = diff === null || diff === 0 ? "text-muted-foreground" : diff > 0 ? "text-emerald-500" : "text-destructive";

  const {
    data: historicalStats,
    isLoading: statsLoading,
    isError: statsError,
    refetch: refetchStats,
  } = useGetRankingPlayerHistoricalStats(setId, entry.canonicalPlayerId, {
    query: {
      enabled: Boolean(setId && entry.canonicalPlayerId),
      queryKey: getGetRankingPlayerHistoricalStatsQueryKey(setId, entry.canonicalPlayerId),
      staleTime: 5 * 60 * 1000,
      gcTime: 60 * 60 * 1000,
      retry: 1,
    },
  });
  const selectedCareerSeason = historicalStats?.career.find(
    (item) => item.season === selectedCareerSeasons.current[entry.canonicalPlayerId],
  ) ?? historicalStats?.career[0] ?? null;
  void careerSelectionVersion;

  const updateActiveSection = useCallback((section: SectionId) => {
    activeSectionRef.current = section;
    activeSections.current[entry.canonicalPlayerId] = section;
    setActiveSection(section);
  }, [entry.canonicalPlayerId]);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const restoredSection = activeSections.current[entry.canonicalPlayerId] ?? "overview";
    activeSectionRef.current = restoredSection;
    setActiveSection(restoredSection);
    container.scrollTop = scrollPositions.current[entry.canonicalPlayerId] ?? 0;

    return () => {
      scrollPositions.current[entry.canonicalPlayerId] = container.scrollTop;
      activeSections.current[entry.canonicalPlayerId] = activeSectionRef.current;
    };
  }, [entry.canonicalPlayerId]);

  const handleContentScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    scrollPositions.current[entry.canonicalPlayerId] = container.scrollTop;
    if (container.scrollHeight > container.clientHeight
      && container.scrollTop + container.clientHeight >= container.scrollHeight - 1) {
      updateActiveSection("history");
      return;
    }

    const containerTop = container.getBoundingClientRect().top;
    const activationLine = containerTop + 24;
    let current: SectionId = "overview";
    (["overview", "logs", "career", "history"] as SectionId[]).forEach((sectionId) => {
      const section = sectionRefs.current[sectionId];
      if (section && section.getBoundingClientRect().top <= activationLine) {
        current = sectionId;
      }
    });
    updateActiveSection(current);
  }, [entry.canonicalPlayerId, updateActiveSection]);

  const scrollToSection = (sectionId: SectionId) => {
    const container = scrollContainerRef.current;
    const section = sectionRefs.current[sectionId];
    if (!container || !section) return;

    updateActiveSection(sectionId);
    const containerTop = container.getBoundingClientRect().top;
    const sectionTop = section.getBoundingClientRect().top;
    const top = container.scrollTop + sectionTop - containerTop;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    container.scrollTo({ top, behavior: reducedMotion ? "auto" : "smooth" });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-start gap-4 p-4 border-b border-border/50 bg-muted/10 shrink-0">
        <div className="scale-110 origin-top-left shrink-0">
          <PlayerHeadshot canonicalPlayerId={entry.canonicalPlayerId} playerName={entry.playerName} eager={true} />
        </div>
        <div className="flex flex-col flex-1 min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold font-display leading-tight truncate">{entry.playerName}</h2>
          <div className="flex items-center gap-2 mt-1">
            <Badge variant="outline" className={`text-xs ${positionClass}`}>{entry.position || "UNK"}</Badge>
            <span className="text-sm text-muted-foreground font-medium uppercase tracking-wider">{entry.team || "FA"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-4 mt-3">
            <div className="flex flex-col">
              <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Overall</span>
              <span className="font-display font-bold text-lg leading-none text-foreground">{userRank ?? "—"}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Positional</span>
              <span className="font-display font-bold text-lg leading-none text-foreground">{posRank}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Tier</span>
              <span className="font-display font-bold text-lg leading-none text-foreground truncate max-w-[100px]" title={tierName}>{tierName || "—"}</span>
            </div>
            {compareMode && (
              <>
                <div className="flex flex-col">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Market</span>
                  <span className="font-display font-bold text-lg leading-none text-foreground">{marketRank ?? "—"}</span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Diff</span>
                  <span className={`font-display font-bold text-lg leading-none ${diffColor}`}>{diffDisplay}</span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      
      <div
        role="tablist"
        aria-label="Player detail sections"
        className="flex h-12 w-full shrink-0 flex-nowrap justify-start overflow-x-auto border-b border-border/50 bg-background px-4 hide-scrollbar"
      >
        {sections.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeSection === id}
            aria-controls={`player-section-${id}`}
            data-testid={`button-player-section-${id}`}
            onClick={() => scrollToSection(id)}
            className={`inline-flex h-full shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
              activeSection === id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === "history"}
          aria-controls="player-section-history"
          data-testid="button-player-section-history"
          onClick={() => scrollToSection("history")}
          className={`inline-flex h-full shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
            activeSection === "history"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-history"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>
            Ranking History
        </button>
      </div>
      {historicalStats?.warning && (
        <p role="status" className="m-3 mb-0 shrink-0 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-muted-foreground">
          {historicalStats.warning}
        </p>
      )}
      <div
        ref={scrollContainerRef}
        data-testid="player-details-scroll"
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        onScroll={handleContentScroll}
      >
          <section
            id="player-section-overview"
            ref={(node) => { sectionRefs.current.overview = node; }}
            aria-labelledby="player-section-overview-heading"
            data-testid="section-player-overview"
            className="scroll-mt-4 p-4"
          >
             <div className="flex flex-col gap-4">
               <h3 id="player-section-overview-heading" className="font-display font-bold text-lg">Current Overview</h3>
               <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 rounded-lg bg-card border border-border shadow-sm">
                 <div>
                   <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Season</p>
                   <p className="font-semibold">{season}</p>
                 </div>
                 <div>
                   <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Scoring</p>
                   <p className="font-semibold">{scoringFormat}</p>
                 </div>
                 <div>
                   <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Team</p>
                   <p className="font-semibold">{entry.team || "Free Agent"}</p>
                 </div>
                 <div>
                   <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Tier</p>
                   <p className="font-semibold">{tierName || "Unassigned"}</p>
                 </div>
                  <div>
                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Overall rank</p>
                    <p className="font-semibold">{userRank ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Positional rank</p>
                    <p className="font-semibold">{posRank}</p>
                  </div>
               </div>
             </div>
          </section>
          <section
            id="player-section-logs"
            ref={(node) => { sectionRefs.current.logs = node; }}
            aria-labelledby="player-section-logs-heading"
            data-testid="section-player-logs"
            className="scroll-mt-4 border-t border-border/50 p-4"
          >
             <h3 id="player-section-logs-heading" className="mb-4 font-display text-lg font-bold">Game Logs</h3>
              {statsLoading ? (
                <div className="animate-pulse rounded-lg border border-border/50 p-6 text-sm text-muted-foreground">
                  Loading ESPN game logs…
                </div>
              ) : historicalStats?.games.length ? (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full min-w-[980px] text-left text-sm">
                   <thead className="bg-muted/50 text-muted-foreground">
                     <tr>
                        <th className="px-3 py-2 font-medium">Week</th>
                        <th className="px-3 py-2 font-medium">Opp</th>
                        <th className="px-3 py-2 font-medium">Date</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 text-right font-medium">Fantasy Pts</th>
                        <th className="px-3 py-2 font-medium">Passing</th>
                        <th className="px-3 py-2 font-medium">Rushing</th>
                        <th className="px-3 py-2 font-medium">Receiving</th>
                        <th className="px-3 py-2 font-medium">Fumbles</th>
                     </tr>
                   </thead>
                   <tbody className="divide-y divide-border">
                      {historicalStats.games.map((game) => (
                        <tr
                          key={game.eventId}
                          className={game.status !== "COMPLETED" ? "bg-muted/15 text-muted-foreground" : "hover:bg-muted/20"}
                        >
                          <td className="px-3 py-2">{game.week}</td>
                          <td className="px-3 py-2 font-medium">
                            {game.homeAway === "AWAY" ? "@" : ""}{game.opponent}
                            {game.result ? <span className="ml-1 text-xs text-muted-foreground">({game.result})</span> : null}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {gameDateLabel(game.date)}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant="outline" className={game.status === "COMPLETED" ? "" : "border-dashed"}>
                              {gameStatusLabel(game.status, game.statusDetail)}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-right font-bold">{game.fantasyPoints ?? "—"}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{passingLine(game.stats)}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{rushingLine(game.stats)}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{receivingLine(game.stats)}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{fumbleLine(game.stats)}</td>
                       </tr>
                     ))}
                   </tbody>
                 </table>
               </div>
             ) : (
                <StatsUnavailable kind="Game Logs" retry={statsError ? () => { void refetchStats(); } : undefined} />
             )}
          </section>
          <section
            id="player-section-career"
            ref={(node) => { sectionRefs.current.career = node; }}
            aria-labelledby="player-section-career-heading"
            data-testid="section-player-career"
            className="scroll-mt-4 border-t border-border/50 p-4"
          >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h3 id="player-section-career-heading" className="font-display text-lg font-bold">Career</h3>
                {historicalStats && historicalStats.career.length > 0 && (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    Season
                    <select
                      aria-label="Career season"
                      className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
                      value={selectedCareerSeason?.season ?? ""}
                      onChange={(event) => {
                        selectedCareerSeasons.current[entry.canonicalPlayerId] = Number(event.target.value);
                        setCareerSelectionVersion((value) => value + 1);
                      }}
                    >
                      {historicalStats.career.map((item) => (
                        <option key={item.season} value={item.season}>{item.season}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {statsLoading ? (
                <div className="animate-pulse rounded-lg border border-border/50 p-6 text-sm text-muted-foreground">
                  Loading ESPN career statistics…
                </div>
              ) : selectedCareerSeason ? (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full min-w-[850px] text-left text-sm">
                   <thead className="bg-muted/50 text-muted-foreground">
                     <tr>
                        <th className="px-3 py-2 font-medium">Season</th>
                        <th className="px-3 py-2 font-medium">Team</th>
                        <th className="px-3 py-2 text-right font-medium">G</th>
                        <th className="px-3 py-2 text-right font-medium">Fantasy Pts</th>
                        <th className="px-3 py-2 font-medium">Passing</th>
                        <th className="px-3 py-2 font-medium">Rushing</th>
                        <th className="px-3 py-2 font-medium">Receiving</th>
                        <th className="px-3 py-2 font-medium">Fumbles</th>
                     </tr>
                   </thead>
                    <tbody>
                      <tr>
                        <td className="px-3 py-2">{selectedCareerSeason.season}</td>
                        <td className="px-3 py-2">{selectedCareerSeason.team ?? "—"}</td>
                        <td className="px-3 py-2 text-right">{selectedCareerSeason.gamesPlayed ?? "—"}</td>
                        <td className="px-3 py-2 text-right font-bold">{selectedCareerSeason.fantasyPoints ?? "—"}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{passingLine(selectedCareerSeason.stats)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{rushingLine(selectedCareerSeason.stats)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{receivingLine(selectedCareerSeason.stats)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{fumbleLine(selectedCareerSeason.stats)}</td>
                      </tr>
                   </tbody>
                 </table>
               </div>
             ) : (
                <StatsUnavailable kind="Career Stats" retry={statsError ? () => { void refetchStats(); } : undefined} />
             )}
          </section>
          <section
            id="player-section-history"
            ref={(node) => { sectionRefs.current.history = node; }}
            aria-labelledby="player-section-history-heading"
            data-testid="section-player-history"
            className="scroll-mt-4 border-t border-border/50 p-4"
          >
             <h3 id="player-section-history-heading" className="font-display font-bold text-lg mb-2">Publication History</h3>
            <p className="text-xs text-muted-foreground mb-4">Tracking how you've ranked {entry.playerName} over time.</p>
            <PlayerHistoryChart setId={setId} playerId={entry.canonicalPlayerId} />
          </section>
      </div>
    </div>
  );
}

export function PlayerOverlay({ setId, season, scoringFormat, openPlayerIds, activePlayerId, onClosePlayer, onCloseAll, onSwitchPlayer, onAddPlayer, entries, posRanks, compareMode, tiers }: PlayerOverlayProps) {
  const isOpen = openPlayerIds.length > 0;
  const [openPicker, setOpenPicker] = useState(false);
  
  const activeEntry = useMemo(() => entries.find(e => e.canonicalPlayerId === activePlayerId), [entries, activePlayerId]);

  if (!isOpen) return null;

  return (
    <Sheet open={isOpen} onOpenChange={(open) => {
      if (!open) {
         onCloseAll();
      }
    }}>
      <SheetContent side="right" className="w-[100vw] sm:max-w-[900px] p-0 flex flex-col h-full bg-background border-l border-border [&>button:first-child]:hidden">
        <SheetHeader className="sr-only">
          <SheetTitle>Player Details</SheetTitle>
          <SheetDescription>View player overview, stats, and ranking history.</SheetDescription>
        </SheetHeader>
        
        {/* Absolute close button outside the scrolling content */}
        <button 
           onClick={onCloseAll}
           className="absolute right-4 top-2 z-50 p-2 bg-background/80 backdrop-blur-sm rounded-full border border-border shadow-sm hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
           aria-label="Close player details overlay"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Custom Header with Tabs */}
        <div className="flex items-center border-b border-border/50 bg-muted/30 pt-2 px-2 overflow-x-auto gap-1 pr-14 flex-nowrap hide-scrollbar">
          {openPlayerIds.map(id => {
            const e = entries.find(x => x.canonicalPlayerId === id);
            if (!e) return null;
            const isActive = id === activePlayerId;
            return (
              <button 
                key={id} 
                onClick={() => onSwitchPlayer(id)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-t-lg border-t border-x transition-colors min-w-max group ${isActive ? 'bg-background border-border text-foreground shadow-[0_1px_0_hsl(var(--background))] z-10 relative' : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/50 relative'}`}
                aria-selected={isActive}
                role="tab"
              >
                <span className="text-xs font-semibold truncate max-w-[120px]">{e.playerName}</span>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onClosePlayer(id);
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      ev.stopPropagation();
                      onClosePlayer(id);
                    }
                  }}
                  className="shrink-0 p-0.5 rounded-sm hover:bg-muted/80 text-muted-foreground hover:text-foreground opacity-50 group-hover:opacity-100 transition-opacity focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  aria-label={`Close ${e.playerName}`}
                >
                  <X className="h-3 w-3" />
                </div>
              </button>
            );
          })}
          
          {/* Picker Combobox */}
          {onAddPlayer && (
            <div className="ml-1 flex items-center px-1 py-1 mb-1 shrink-0">
              <Popover open={openPicker} onOpenChange={setOpenPicker}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 text-xs border-dashed gap-1 bg-transparent px-2">
                    <Plus className="h-3 w-3" /> Add Player
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-[250px]" align="start">
                  <Command>
                    <CommandInput placeholder="Search players..." />
                    <CommandList>
                      <CommandEmpty>No player found.</CommandEmpty>
                      <CommandGroup>
                        {entries.filter(e => !openPlayerIds.includes(e.canonicalPlayerId)).slice(0, 50).map((e) => (
                          <CommandItem
                            key={e.canonicalPlayerId}
                            value={`${e.playerName} ${e.position} ${e.team || ""}`}
                            onSelect={() => {
                              onAddPlayer(e.canonicalPlayerId);
                              setOpenPicker(false);
                            }}
                          >
                             <span className="flex min-w-0 items-center gap-2">
                               <Badge
                                 variant="outline"
                                 data-testid={`badge-player-picker-position-${e.canonicalPlayerId}`}
                                 className={`min-w-8 justify-center px-1.5 py-0 text-[10px] font-bold ${getPositionColorClass(e.position)}`}
                               >
                                 {e.position || "UNK"}
                               </Badge>
                              <span className="truncate">{e.playerName}</span>
                            </span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          )}
        </div>

        {activeEntry ? (
           <PlayerDetailsContent 
             setId={setId} 
             season={season}
             scoringFormat={scoringFormat}
             entry={activeEntry} 
             posRank={posRanks[activeEntry.canonicalPlayerId] || "—"} 
             tierName={tiers.find(t => t.id === activeEntry.tierId)?.name}
             compareMode={compareMode}
           />
        ) : (
           <div className="flex-1 flex items-center justify-center text-muted-foreground">Select a player to view details</div>
        )}
      </SheetContent>
    </Sheet>
  );
}
