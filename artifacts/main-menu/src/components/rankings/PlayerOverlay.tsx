import { useState, useMemo } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { X, Activity, CalendarDays, LayoutDashboard, Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { getPositionColorClass } from "./PlayerRow";
import { PlayerHeadshot } from "./PlayerHeadshot";
import { useGetRankingPlayerHistory, getGetRankingPlayerHistoryQueryKey, type RankingSetEntry, type RankingTier, type RankingPlayerHistoryEntry } from "@workspace/api-client-react";

// Stats Contracts
export interface PlayerPassingStats {
  yards?: number | null;
  touchdowns?: number | null;
  interceptions?: number | null;
}
export interface PlayerRushingStats {
  yards?: number | null;
  touchdowns?: number | null;
}
export interface PlayerReceivingStats {
  receptions?: number | null;
  yards?: number | null;
  touchdowns?: number | null;
  targets?: number | null;
}

export interface PlayerCareerStats {
  season: number;
  team?: string | null;
  gamesPlayed?: number | null;
  fantasyPoints?: number | null;
  passing?: PlayerPassingStats;
  rushing?: PlayerRushingStats;
  receiving?: PlayerReceivingStats;
  provenanceScoringFormat?: string | null;
}

export interface PlayerGameLog {
  week: number;
  opponent?: string | null;
  result?: string | null;
  fantasyPoints?: number | null;
  passing?: PlayerPassingStats;
  rushing?: PlayerRushingStats;
  receiving?: PlayerReceivingStats;
  provenanceScoringFormat?: string | null;
}

export interface PlayerDetailsData {
  career: PlayerCareerStats[] | null;
  gameLogs: PlayerGameLog[] | null;
}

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

function PlayerDetailsContent({ 
  setId, season, scoringFormat, entry, posRank, tierName, compareMode, 
  activeTab, onTabChange 
}: { 
  setId: string, season: number, scoringFormat: string, entry: RankingSetEntry, posRank: string, tierName?: string, compareMode: boolean,
  activeTab: string, onTabChange: (v: string) => void
}) {
  const positionClass = getPositionColorClass(entry.position);
  
  const userRank = typeof entry.rank === "number" && Number.isFinite(entry.rank) && !Number.isNaN(entry.rank) ? entry.rank : null;
  const mRank = entry.marketRank;
  const marketRank = typeof mRank === "number" && Number.isFinite(mRank) && !Number.isNaN(mRank) ? mRank : null;
  
  const diff = marketRank !== null && userRank !== null ? marketRank - userRank : null;
  const diffDisplay = diff === null ? "—" : diff === 0 ? "—" : diff > 0 ? `+${diff}` : `${diff}`;
  const diffColor = diff === null || diff === 0 ? "text-muted-foreground" : diff > 0 ? "text-emerald-500" : "text-destructive";

  // Data contract
  const data: PlayerDetailsData = { career: null, gameLogs: null };

  return (
    <div className="flex flex-col h-full overflow-hidden">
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
      
      <Tabs value={activeTab} onValueChange={onTabChange} className="flex-1 flex flex-col min-h-0">
        <TabsList className="w-full justify-start rounded-none border-b border-border/50 bg-background h-12 shrink-0 px-4 overflow-x-auto flex-nowrap hide-scrollbar">
          <TabsTrigger value="overview" className="gap-2 whitespace-nowrap"><LayoutDashboard className="h-4 w-4" /> Overview</TabsTrigger>
          <TabsTrigger value="logs" className="gap-2 whitespace-nowrap"><CalendarDays className="h-4 w-4" /> Game Logs</TabsTrigger>
          <TabsTrigger value="career" className="gap-2 whitespace-nowrap"><Activity className="h-4 w-4" /> Career</TabsTrigger>
          <TabsTrigger value="history" className="gap-2 whitespace-nowrap">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-history"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>
            Ranking History
          </TabsTrigger>
        </TabsList>
        <div className="flex-1 overflow-y-auto">
          <TabsContent value="overview" className="p-4 m-0">
             <div className="flex flex-col gap-4">
               <h3 className="font-display font-bold text-lg">Current Overview</h3>
               <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 rounded-lg bg-card border border-border shadow-sm">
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
               </div>
             </div>
          </TabsContent>
          <TabsContent value="logs" className="p-4 m-0">
             {data.gameLogs ? (
               <div className="overflow-x-auto rounded-md border border-border">
                 <table className="w-full text-sm text-left">
                   <thead className="bg-muted/50 text-muted-foreground">
                     <tr>
                       <th className="px-4 py-2 font-medium">Week</th>
                       <th className="px-4 py-2 font-medium">Opp</th>
                       <th className="px-4 py-2 font-medium text-right">FPTS</th>
                     </tr>
                   </thead>
                   <tbody className="divide-y divide-border">
                     {data.gameLogs.map((log) => (
                       <tr key={log.week} className="hover:bg-muted/20">
                         <td className="px-4 py-2">{log.week}</td>
                         <td className="px-4 py-2">{log.opponent || "—"} {log.result ? `(${log.result})` : ""}</td>
                         <td className="px-4 py-2 text-right font-bold">{log.fantasyPoints ?? "—"}</td>
                       </tr>
                     ))}
                   </tbody>
                 </table>
               </div>
             ) : (
               <div className="p-8 border border-dashed border-border/50 rounded-lg bg-muted/20 text-center text-muted-foreground flex flex-col items-center gap-2">
                 <CalendarDays className="h-8 w-8 opacity-50" />
                 <p className="font-medium">Game Logs Unavailable</p>
                 <p className="text-xs">Historical game performance is not available for this data source.</p>
               </div>
             )}
          </TabsContent>
          <TabsContent value="career" className="p-4 m-0">
             {data.career ? (
               <div className="overflow-x-auto rounded-md border border-border">
                 <table className="w-full text-sm text-left">
                   <thead className="bg-muted/50 text-muted-foreground">
                     <tr>
                       <th className="px-4 py-2 font-medium">Season</th>
                       <th className="px-4 py-2 font-medium">Team</th>
                       <th className="px-4 py-2 font-medium text-right">G</th>
                       <th className="px-4 py-2 font-medium text-right">FPTS</th>
                     </tr>
                   </thead>
                   <tbody className="divide-y divide-border">
                     {data.career.map((c) => (
                       <tr key={c.season} className="hover:bg-muted/20">
                         <td className="px-4 py-2">{c.season}</td>
                         <td className="px-4 py-2">{c.team || "—"}</td>
                         <td className="px-4 py-2 text-right">{c.gamesPlayed ?? "—"}</td>
                         <td className="px-4 py-2 text-right font-bold">{c.fantasyPoints ?? "—"}</td>
                       </tr>
                     ))}
                   </tbody>
                 </table>
               </div>
             ) : (
               <div className="p-8 border border-dashed border-border/50 rounded-lg bg-muted/20 text-center text-muted-foreground flex flex-col items-center gap-2">
                 <Activity className="h-8 w-8 opacity-50" />
                 <p className="font-medium">Career Stats Unavailable</p>
                 <p className="text-xs">Aggregated career statistics are not available for this data source.</p>
               </div>
             )}
          </TabsContent>
          <TabsContent value="history" className="p-4 m-0">
            <h3 className="font-display font-bold text-lg mb-2">Publication History</h3>
            <p className="text-xs text-muted-foreground mb-4">Tracking how you've ranked {entry.playerName} over time.</p>
            <PlayerHistoryChart setId={setId} playerId={entry.canonicalPlayerId} />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}

export function PlayerOverlay({ setId, season, scoringFormat, openPlayerIds, activePlayerId, onClosePlayer, onCloseAll, onSwitchPlayer, onAddPlayer, entries, posRanks, compareMode, tiers }: PlayerOverlayProps) {
  const isOpen = openPlayerIds.length > 0;
  const [openPicker, setOpenPicker] = useState(false);
  
  // Track active tab per player ID to persist section on switch
  const [activeTabs, setActiveTabs] = useState<Record<string, string>>({});

  const activeEntry = useMemo(() => entries.find(e => e.canonicalPlayerId === activePlayerId), [entries, activePlayerId]);

  const handleTabChange = (val: string) => {
    if (activePlayerId) {
      setActiveTabs(prev => ({ ...prev, [activePlayerId]: val }));
    }
  };

  const currentTab = activePlayerId ? (activeTabs[activePlayerId] || "overview") : "overview";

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
                            <span className="flex items-center gap-2">
                              <span className="w-6 text-[10px] text-muted-foreground font-bold">{e.position}</span>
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
             activeTab={currentTab}
             onTabChange={handleTabChange}
           />
        ) : (
           <div className="flex-1 flex items-center justify-center text-muted-foreground">Select a player to view details</div>
        )}
      </SheetContent>
    </Sheet>
  );
}
