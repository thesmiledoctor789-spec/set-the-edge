import { Fragment, useState, useMemo, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { useGetRankingSet, getGetRankingSetQueryKey } from "@workspace/api-client-react";
import { AlertCircle, Search, LayoutList, Layers, Clock, Info } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { PlayerRow } from "./PlayerRow";
import { TierBoard } from "./TierBoard";
import { PlayerOverlay } from "./PlayerOverlay";
import { RankingPublication } from "./RankingPublication";
import { useRankingOrder, type OrderStatus } from "./use-ranking-order";
import { computePositionalRanks, sortEntries, type ComparisonBasis } from "./ranking-presentation";
import { RankingsExportMenu } from "./export/RankingsExportMenu";

/** Mirrors TierBoard's tier palette (index order of the current tier config). */
export function getListTierColorClass(index: number, isUnassigned: boolean) {
  if (isUnassigned) return "bg-muted/30 text-muted-foreground border-l-muted-foreground/40";
  const colors = [
    "bg-red-500/15 text-red-600 dark:text-red-400 border-l-red-500",
    "bg-orange-500/15 text-orange-600 dark:text-orange-400 border-l-orange-500",
    "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-l-yellow-500",
    "bg-green-500/15 text-green-600 dark:text-green-400 border-l-green-500",
    "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-l-blue-500",
    "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-l-indigo-500",
    "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-l-purple-500",
    "bg-pink-500/15 text-pink-600 dark:text-pink-400 border-l-pink-500"
  ];
  return colors[index % colors.length];
}

interface RankingsBoardProps {
  setId: string;
  onStatus?: (status: OrderStatus) => void;
  /** Header slot owned by RankingsWorkspace; publication renders there beside the title. */
  publicationSlot?: HTMLElement | null;
}

type PositionFilter = "ALL" | "QB" | "RB" | "WR" | "TE";

export function RankingsBoard({ setId, onStatus, publicationSlot }: RankingsBoardProps) {
  const { data, isLoading, error, refetch } = useGetRankingSet(setId, {
    query: {
      enabled: !!setId,
      queryKey: getGetRankingSetQueryKey(setId)
    }
  });

  const [search, setSearch] = useState("");
  const [view, setView] = useState<"list" | "tiers">("list");
  const [positionFilter, setPositionFilter] = useState<PositionFilter>("ALL");
  const [compareMode, setCompareMode] = useState(false);
  const [comparisonBasis, setComparisonBasis] = useState<ComparisonBasis>("overall");
  const [sortMode, setSortMode] = useState<"my_rankings" | "market" | "difference">("my_rankings");

  const [openPlayerIds, setOpenPlayerIds] = useState<string[]>([]);
  const [activePlayerId, setActivePlayerId] = useState<string | null>(null);

  const handleOpenPlayer = (id: string) => {
    setOpenPlayerIds(prev => {
      if (!prev.includes(id)) return [...prev, id];
      return prev;
    });
    setActivePlayerId(id);
  };

  const handleClosePlayer = (id: string) => {
    setOpenPlayerIds(prev => {
      const next = prev.filter(p => p !== id);
      if (activePlayerId === id) {
        setActivePlayerId(next[next.length - 1] || null);
      }
      return next;
    });
  };

  const handleSwitchPlayer = (id: string) => {
    setActivePlayerId(id);
  };

  const handleCloseAll = () => {
    setOpenPlayerIds([]);
    setActivePlayerId(null);
  };


  useEffect(() => {
    if (!compareMode) {
      setSortMode("my_rankings");
    }
  }, [compareMode]);

  const order = useRankingOrder(setId, data, refetch, onStatus);
  const initializedFor = useRef<string | null>(null);
  useEffect(() => {
    if (view === "tiers" && data && !order.pending && !order.conflict && order.tiers === null && initializedFor.current !== setId) {
      initializedFor.current = setId;
      order.initialize();
    }
  }, [view, data, order.pending, order.conflict, order.tiers, order.initialize, setId]);

  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  // Click-to-move: click a player to pick them up, then click where they go.
  const [picked, setPicked] = useState<string | null>(null);

  const posRanks = useMemo(() => computePositionalRanks(order.entries), [order.entries]);

  const filteredEntries = useMemo(() => {
    let result = order.entries;

    if (positionFilter !== "ALL") {
      result = result.filter(e => e.position === positionFilter);
    }

    if (search.trim()) {
      const lowerSearch = search.toLowerCase();
      result = result.filter(e => {
        const safeName = (e.playerName || "").toLowerCase();
        const safeTeam = (e.team || "").toLowerCase();
        const safePos = (e.position || "").toLowerCase();
        return safeName.includes(lowerSearch) ||
               safeTeam.includes(lowerSearch) ||
               safePos.includes(lowerSearch);
      });
    }

    return result;
  }, [order.entries, search, positionFilter]);

  const activeSortMode = view === "tiers" ? "my_rankings" : sortMode;
  const displayEntries = useMemo(() => sortEntries(filteredEntries, activeSortMode, compareMode, comparisonBasis, posRanks), [filteredEntries, activeSortMode, compareMode, comparisonBasis, posRanks]);
  const visibleIds = displayEntries.map(entry => entry.canonicalPlayerId);
  const isMarketSort = compareMode && activeSortMode !== "my_rankings";
  const moveLocked = order.pending || order.conflict || isMarketSort;
  const pickedVisible = picked !== null && visibleIds.includes(picked);
  const pickedName = picked ? order.entries.find(entry => entry.canonicalPlayerId === picked)?.playerName?.trim() || "this player" : null;

  // Drop the pick-up if it can no longer be placed (set changed, filtered out,
  // sorting locked) and let Escape cancel it.
  useEffect(() => {
    if (picked !== null && (!pickedVisible || moveLocked || view !== "list")) setPicked(null);
  }, [picked, pickedVisible, moveLocked, view]);
  useEffect(() => { setPicked(null); }, [setId]);
  useEffect(() => {
    if (picked === null) return;
    const cancel = (event: KeyboardEvent) => { if (event.key === "Escape") setPicked(null); };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [picked]);

  /** First click picks a player up; the next click on another row puts them there. */
  const pickOrPlace = (id: string, index: number, tierId: string | null) => {
    if (moveLocked) return;
    if (picked === null) { setPicked(id); return; }
    if (picked === id) { setPicked(null); return; }
    const source = visibleIds.indexOf(picked);
    if (source >= 0) {
      if (order.tiers !== null) {
        // Land on the clicked row's side of the list and join its tier.
        order.moveTier(visibleIds, picked, tierId, id, source < index);
      } else {
        order.move(visibleIds, picked, index);
      }
    }
    setPicked(null);
  };

  if (error && !data) {
    const status = (error as any)?.status;
    const isAuthError = status === 401 || status === 403;

    return (
      <Alert variant="destructive" className="mt-8">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>{isAuthError ? "Authentication Required" : "Error loading ranking set"}</AlertTitle>
        <AlertDescription className="flex flex-col gap-2 mt-2">
          <p>{isAuthError ? "Your session has expired or you lack permission to view this ranking set." : "We couldn't load this ranking set."}</p>
          <div>
            {isAuthError ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/sign-in?redirect_url=%2Frankings">Sign in to continue</Link>
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                Retry
              </Button>
            )}
          </div>
        </AlertDescription>
      </Alert>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="mt-8 space-y-4">
        <Skeleton className="h-10 w-full max-w-sm" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const { set, entries } = data;

  const modeLabel = set.mode === "DRAFT" ? "Draft" : set.mode === "REST_OF_SEASON" ? "Rest-of-Season" : "Weekly";
  const scoringLabel = set.scoringFormat === "HALF_PPR" ? "Half PPR" : set.scoringFormat === "PPR" ? "Full PPR" : "Standard";

  const title = `${set.season} ${modeLabel} Rankings`;
  const sourceAsOfStr = set.sourceAsOf ? new Date(set.sourceAsOf).toLocaleDateString() : "Unknown";
  const isStale = set.sourceAsOf && (new Date().getTime() - new Date(set.sourceAsOf).getTime() > 48 * 60 * 60 * 1000);

  const publication = (
    <RankingPublication
      setId={setId}
      orderDirty={order.dirty}
      orderPending={order.pending}
      orderConflict={order.conflict}
      expectedRevision={data.set.revision}
      existingPlayerIds={new Set(order.entries.map(e => e.canonicalPlayerId))}
      onPlayerAdded={handleOpenPlayer}
      onStaleRevision={() => {
        // Only a clean, idle order may adopt the latest persisted revision.
        // Read live draft state: this runs after an async publish, and edits made
        // while it was in flight may not be reflected in this render's order.dirty.
        if (order.isCleanAndIdle()) void order.reload();
      }}
    />
  );

  return (
    <div className="flex flex-col space-y-6">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-3 sm:flex-1 sm:flex-row sm:items-center">
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Search players..."
                aria-label="Search players"
                className="pl-9 bg-card/50 w-full"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <Tabs value={positionFilter} onValueChange={(v) => setPositionFilter(v as PositionFilter)} className="w-full sm:w-auto">
              <TabsList className="bg-card/50 w-full justify-start overflow-x-auto sm:justify-center">
                <TabsTrigger value="ALL">ALL</TabsTrigger>
                <TabsTrigger value="QB">QB</TabsTrigger>
                <TabsTrigger value="RB">RB</TabsTrigger>
                <TabsTrigger value="WR">WR</TabsTrigger>
                <TabsTrigger value="TE">TE</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <div className="flex items-center gap-2">
              <Switch id="compare-market" checked={compareMode} onCheckedChange={setCompareMode} />
              <label htmlFor="compare-market" className="text-sm font-medium leading-none cursor-pointer">
                Compare to Market <span className="text-muted-foreground">{compareMode ? "ON" : "OFF"}</span>
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center self-start sm:self-auto rounded-md border border-border/50 bg-card/50 p-1">
            <Button variant={view === "list" ? "secondary" : "ghost"} aria-pressed={view === "list"} onClick={() => setView("list")} size="sm" className="h-7 px-3 shadow-none">
              <LayoutList className="mr-2 h-4 w-4" />
              List
            </Button>
            <Button variant={view === "tiers" ? "secondary" : "ghost"} aria-pressed={view === "tiers"} size="sm" className="h-7 px-3" onClick={() => setView("tiers")}>
              <Layers className="mr-2 h-4 w-4" />
              Tiers
            </Button>
          </div>

          <RankingsExportMenu
            set={{ name: data.set.name, season: data.set.season, mode: data.set.mode, scoringFormat: data.set.scoringFormat, week: data.set.week }}
            canonicalEntries={order.entries}
            currentEntries={displayEntries}
            tiers={order.tiers}
            posRanks={posRanks}
            view={view}
            compareMode={compareMode}
            positionFilter={positionFilter}
            search={search}
            orderDirty={order.dirty}
            orderPending={order.pending}
            orderConflict={order.conflict}
          />

          {compareMode && (
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <label htmlFor="comparison-basis" className="text-xs font-medium text-muted-foreground">Compare:</label>
              <select id="comparison-basis" aria-label="Market comparison basis" value={comparisonBasis}
                onChange={e => setComparisonBasis(e.target.value as ComparisonBasis)}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm">
                <option value="overall">Overall rank</option>
                <option value="position">Position rank</option>
              </select>
              <label htmlFor="market-sort" className="text-xs font-medium text-muted-foreground">Sort:</label>
              <select
                id="market-sort"
                aria-label="Sort rankings"
                value={activeSortMode}
                onChange={e => setSortMode(e.target.value as any)}
                className="h-8 rounded-md border border-input bg-background px-2 py-1 text-sm transition-colors focus:outline-none focus:ring-1 focus:ring-primary"
                disabled={view === "tiers"}
              >
                <option value="my_rankings">My Rankings</option>
                <option value="market">Market</option>
                <option value="difference">Market Difference</option>
              </select>
              {view === "tiers" && (
                <span className="text-[10px] text-muted-foreground ml-1">
                  (In List View)
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {publicationSlot ? createPortal(publication, publicationSlot) : publication}
      {compareMode && <p className="text-xs text-muted-foreground">
        {comparisonBasis === "position" ? "Differences compare your position rank with the full market position rank. " : ""}
        Untiered players have no difference score and appear last when sorting by Market Difference.
      </p>}

      <div className="space-y-2 text-sm">
        <p role="status" aria-live="polite">
          {order.pending ? "Saving / loading order… Editing is temporarily disabled." : order.dirty ? "Unsaved changes" : "Saved order"}
        </p>
        <p className="text-xs text-muted-foreground">Drag a row or card on desktop, or use Move up / Move down. On touch screens, scroll normally and use the arrow buttons.</p>
        {order.error && <div role="alert" className="text-destructive">{order.error}</div>}
        {error && data && <p role="alert">Could not refresh this ranking. Your displayed order has been retained.</p>}
        <div className="flex gap-2">
          {order.dirty && <Button size="sm" variant="outline" disabled={order.pending || order.conflict} onClick={order.retry}>Retry save</Button>}
          <Button size="sm" variant="ghost" disabled={order.pending} onClick={() => void order.reload()}>Reload saved order</Button>
        </div>
      </div>

      {isMarketSort && view === "list" && (
        <Alert variant="default" className="bg-muted/50 text-muted-foreground border-border/50 py-2">
          <Info className="h-4 w-4" />
          <AlertDescription className="text-xs ml-1">
            Player reordering is disabled while sorted by {activeSortMode === "market" ? "Market" : "Difference"}. Return to "My Rankings" to edit your order.
          </AlertDescription>
        </Alert>
      )}

      {view === "list" && picked !== null && pickedVisible && (
        <div role="status" data-testid="ranking-move-banner"
          className="sticky top-2 z-20 flex items-center justify-between gap-3 rounded-lg border border-primary/50 bg-primary/15 px-3 py-2 text-sm text-foreground shadow-sm backdrop-blur">
          <span>Moving <strong>{pickedName}</strong> — click the player whose spot they should take.</span>
          <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0" onClick={() => setPicked(null)}>Cancel</Button>
        </div>
      )}

      {view === "tiers" ? (
        <TierBoard order={order} displayEntries={displayEntries} compareMode={compareMode} comparisonBasis={comparisonBasis} posRanks={posRanks} onOpenPlayer={handleOpenPlayer} />
      ) : (
        <div className="rounded-xl border border-border/50 bg-card/30 overflow-hidden">
          {displayEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-muted-foreground">
              {entries.length === 0 ? (
                <p>This ranking set has no players yet.</p>
              ) : (
                <p>No players match your search and filter criteria.</p>
              )}
            </div>
          ) : (
            <div className="flex flex-col">
              <div className="flex items-center gap-1 px-2 py-1.5 sm:px-3 border-b border-border/50 bg-muted/20 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <div className="w-4 shrink-0"></div>
                <div className="w-7 sm:w-12 flex-shrink-0 text-center" title="Your Rank">
                  <span className="sm:hidden">Rnk</span>
                  <span className="hidden sm:inline">{compareMode ? "Your Rank" : "Rank"}</span>
                </div>
                <div className="w-7 flex-shrink-0"></div>
                <div className="ml-2 flex-1">Player</div>
                <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-4">
                  <div className="w-10 sm:w-12 text-right">Pos</div>
                  <div className="w-8 sm:w-10 text-center">Tier</div>
                  {compareMode && (
                     <div className="hidden sm:flex items-center gap-4">
                       <div className="w-10 sm:w-16 text-right" title="Market Rank">Market</div>
                       <div className="w-10 sm:w-16 text-right" title="Difference">Diff</div>
                     </div>
                  )}
                  <div className="ml-1 w-14"></div>
                </div>
              </div>

              <div className="divide-y divide-border/50">
                {displayEntries.map((entry, index) => {
                  const id = entry.canonicalPlayerId;
                  // Separators only when the list reflects canonical order; market sorts would interleave tiers.
                  const tierList = order.tiers;
                  const showSeparator = !!tierList && tierList.length > 0 && !isMarketSort &&
                    (index === 0 || (displayEntries[index - 1].tierId ?? null) !== (entry.tierId ?? null));
                  const tierIdx = tierList ? tierList.findIndex(t => t.id === entry.tierId) : -1;
                  const tierLabel = tierIdx >= 0 ? tierList![tierIdx].name : "Unassigned";
                  const tierTotal = showSeparator ? order.entries.filter(e => (e.tierId ?? null) === (entry.tierId ?? null)).length : 0;
                  const row = <PlayerRow key={id} entry={entry} tierName={order.tiers?.find(t => t.id === entry.tierId)?.name}
                    posRank={posRanks[id] || "—"}
                    comparisonBasis={comparisonBasis}
                    compareMode={compareMode}
                    isMarketSort={isMarketSort}
                    eagerHeadshot={index < 12}
                    disabled={order.pending || order.conflict || isMarketSort} canMoveUp={index > 0} canMoveDown={index < visibleIds.length - 1}
                    onMoveUp={() => order.move(visibleIds, id, index - 1)}
                    onMoveDown={() => order.move(visibleIds, id, index + 1)}
                    dragging={dragged === id}
                    moveState={picked === null ? "idle" : picked === id ? "picked" : "target"}
                    movingName={pickedName ?? undefined}
                    onPick={() => pickOrPlace(id, index, entry.tierId ?? null)}
                    dropEdge={dropTarget?.id === id ? (dropTarget.after ? "bottom" : "top") : undefined}
                    onDragStart={event => {
                      if (order.pending || order.conflict || isMarketSort) { event.preventDefault(); return; }
                      setPicked(null);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", id);
                      setDragged(id);
                    }}
                    onDragOver={event => {
                      if (!dragged || order.pending || order.conflict || isMarketSort) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      const bounds = event.currentTarget.getBoundingClientRect();
                      const after = event.clientY > bounds.top + bounds.height / 2;
                      if (dropTarget?.id !== id || dropTarget.after !== after) {
                        setDropTarget({ id, after });
                      }
                    }}
                    onDrop={event => {
                      event.preventDefault();
                      if (dragged && dropTarget?.id === id && !order.pending && !order.conflict && !isMarketSort) {
                        if (order.tiers !== null) {
                          // The hovered row determines the destination tier, including
                          // boundary drops that change membership but not overall rank.
                          order.moveTier(visibleIds, dragged, entry.tierId ?? null, id, dropTarget.after);
                        } else {
                          const source = visibleIds.indexOf(dragged);
                          const insertion = index + (dropTarget.after ? 1 : 0);
                          order.move(visibleIds, dragged, Math.max(0, Math.min(visibleIds.length - 1, insertion - (source < insertion ? 1 : 0))));
                        }
                      }
                      setDragged(null); setDropTarget(null);
                    }}
                    onDragEnd={() => { setDragged(null); setDropTarget(null); }}
                    onOpenPlayer={() => handleOpenPlayer(id)}
                  />;
                  if (!showSeparator) return row;
                  return (
                    <Fragment key={id}>
                      <div role="separator" aria-label={`Tier ${tierLabel}`} data-testid="list-tier-separator"
                        className={`flex items-center justify-between border-l-4 px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${getListTierColorClass(tierIdx, tierIdx < 0)}`}>
                        <span className="font-display">{tierIdx >= 0 ? `Tier ${tierLabel}` : tierLabel}</span>
                        <span className="tabular-nums font-medium opacity-80">{tierTotal} {tierTotal === 1 ? "player" : "players"}</span>
                      </div>
                      {row}
                    </Fragment>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-xs text-muted-foreground bg-muted/20 rounded-md">
        <div className="flex items-center gap-1.5">
          <Info className="h-3.5 w-3.5" />
          <span>Seed: <strong className="text-foreground">Stats Guy MV</strong> (all modes share identical methodology)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Clock className={`h-3.5 w-3.5 ${isStale ? "text-warning" : ""}`} />
          <span className={isStale ? "text-warning font-medium" : ""}>
            Baseline As Of: {sourceAsOfStr} {isStale && "(Stale)"}
          </span>
        </div>
      </div>
      <PlayerOverlay
        setId={setId}
        season={data?.set.season ?? 2024}
        scoringFormat={data?.set.scoringFormat ?? "HALF_PPR"}
        openPlayerIds={openPlayerIds}
        activePlayerId={activePlayerId}
        onClosePlayer={handleClosePlayer}
        onCloseAll={handleCloseAll}
        onSwitchPlayer={handleSwitchPlayer}
        onAddPlayer={handleOpenPlayer}
        entries={order.entries}
        posRanks={posRanks}
        compareMode={compareMode}
        tiers={order.tiers || []}
      />
    </div>
  );
}
