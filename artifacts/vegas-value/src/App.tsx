import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import { FeedbackButton, useEntitlements } from "@workspace/access";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Controls } from "@/components/Controls";
import { PlayerTable, SORT_LABELS, type SortKey } from "@/components/PlayerTable";
import { PlayerDetail } from "@/components/PlayerDetail";
import { Disagreements } from "@/components/Disagreements";
import { NoMarketList } from "@/components/NoMarketList";
import { DraftProfile } from "@/components/DraftProfile";
import { useProps } from "@/hooks/useProps";
import { useBookStatus } from "@/hooks/useBookStatus";
import { useWeeklyBoard } from "@/hooks/useWeeklyBoard";
import { useWeeklyAdminRefresh } from "@/hooks/useWeeklyAdminRefresh";
import { WeeklyView } from "@/components/weekly/WeeklyView";
import { WeeklyGate } from "@/components/weekly/WeeklyGate";
import { ParlaySlip } from "@/components/weekly/parlay/ParlaySlip";
import { ParlayProvider } from "@/hooks/useParlay";
import { usePlatformData } from "@/hooks/usePlatformData";
import { useVegasBoard } from "@/hooks/useVegasBoard";
import { filterRows, sortRows } from "@/lib/vegas/tableView";
import {
  DEFAULT_TIERS,
  type TierThresholds,
} from "@/lib/vegas/comparison";
import { PLATFORMS, type PlatformId } from "@/lib/market/marketModels";
import type { ScoringOption } from "@/lib/scoring/league";
import type { BoardPlayer } from "@/lib/vegas/board";

type ViewMode = "season" | "weekly";

const POSITIONS = ["ALL", "QB", "RB", "WR", "TE"] as const;
const SORT_CYCLE: SortKey[] = [
  "vegasRank",
  "largestValue",
  "largestOvervaluation",
  "absDiff",
  "adp",
  "fantasyPoints",
  "position",
  "name",
];

function App() {
  const [scoring, setScoring] = useState<ScoringOption>("Half PPR");
  const [tePremium, setTePremium] = useState(false);
  const [focusPlatform, setFocusPlatform] = useState<PlatformId>("sleeper");
  const [tiers, setTiers] = useState<TierThresholds>(DEFAULT_TIERS);
  const [positionFilter, setPositionFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("vegasRank");
  const [selected, setSelected] = useState<BoardPlayer | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("season");

  // Premium gating. Season Long is fully free; the entire weekly experience
  // (and the parlay builder inside it) is Premium. We treat "unlocked" as
  // premium once entitlements have loaded. While loading for a signed-in user
  // we don't render the gate (avoids flashing it at premium users) and we hold
  // the weekly fetch until we know the plan.
  const { isPremium, isLoading: entitlementsLoading } = useEntitlements();
  const weeklyUnlocked = isPremium;

  const { data: props, loading, usingFixture } = useProps(2026);
  // Weekly odds board — only polls while the THIS WEEK tab is active AND the
  // user is Premium. Free users never trigger a weekly data fetch.
  const {
    data: weeklyBoard,
    loading: weeklyLoading,
    error: weeklyError,
    refetch: refetchWeeklyBoard,
  } = useWeeklyBoard(viewMode === "weekly" && weeklyUnlocked);
  const {
    isAdmin: canRefreshWeekly,
    refreshing: weeklyRefreshing,
    error: weeklyRefreshError,
    refresh: refreshWeekly,
  } = useWeeklyAdminRefresh(
    refetchWeeklyBoard,
    viewMode === "weekly" && weeklyUnlocked,
  );
  const {
    data: bookStatus,
    loading: bookStatusLoading,
    refetch: refetchBookStatus,
  } = useBookStatus();
  const { datasets, refreshAll, syncing } = usePlatformData(scoring);

  const board = useVegasBoard({
    props,
    datasets,
    scoring,
    tePremium,
    focusPlatform,
    tiers,
  });

  const visibleRows = useMemo(() => {
    const filtered = filterRows(board.players, {
      position: positionFilter,
      search,
    });
    return sortRows(filtered, sortKey, focusPlatform);
  }, [board.players, positionFilter, search, sortKey, focusPlatform]);

  // No-market players (excluded from rankings) matching the current filters.
  const noMarketRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return board.noMarketPlayers.filter((p) => {
      if (positionFilter !== "ALL" && p.position !== positionFilter) return false;
      if (q && !`${p.name} ${p.nflTeam}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [board.noMarketPlayers, positionFilter, search]);

  const otherPlatforms = PLATFORMS.filter(
    (p) => p.available && p.id !== focusPlatform,
  ).map((p) => p.id);

  const propsByKey = useMemo(
    () => new Map((props?.players ?? []).map((p) => [p.playerKey, p])),
    [props],
  );

  const refreshing = Boolean(syncing.sleeper || syncing.espn);

  return (
    <div className="flex min-h-screen flex-col bg-background selection:bg-primary/30">
      <header className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between px-4 sm:px-6">
          <a href="/" className="flex items-center gap-2.5">
            <BrandLogo className="h-9 w-9 shrink-0" />
            <BrandWordmark className="font-display text-xl font-extrabold tracking-tight text-foreground" />
          </a>
          <a
            href="/"
            className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">All tools</span>
          </a>
        </div>
      </header>

      {/* Top-level mode switch: SEASON LONG | THIS WEEK. */}
      <div className="flex items-center gap-1 border-b border-border/50 bg-background/60 px-4 py-2 sm:px-6">
        <div className="inline-flex rounded-md border border-border/60 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode("season")}
            aria-pressed={viewMode === "season"}
            className={
              "rounded px-3 py-1 text-xs font-bold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
              (viewMode === "season"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground")
            }
            data-testid="mode-season"
          >
            Season Long
          </button>
          <button
            type="button"
            onClick={() => setViewMode("weekly")}
            aria-pressed={viewMode === "weekly"}
            className={
              "rounded px-3 py-1 text-xs font-bold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
              (viewMode === "weekly"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground")
            }
            data-testid="mode-weekly"
          >
            This Week
          </button>
        </div>
      </div>

      {viewMode === "season" && (
        <Controls
          scoring={scoring}
          onScoringChange={setScoring}
          tePremium={tePremium}
          onTePremiumChange={setTePremium}
          focusPlatform={focusPlatform}
          onFocusPlatformChange={setFocusPlatform}
          props={props}
          usingFixture={usingFixture}
          onRefresh={() => {
            refreshAll();
            refetchBookStatus();
          }}
          refreshing={refreshing}
          bookStatus={bookStatus}
          bookStatusLoading={bookStatusLoading}
        />
      )}

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6">
        <div className="mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-extrabold tracking-tight">
              Vegas Value
            </h1>
            <span
              className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary"
              data-testid="premium-badge"
            >
              Premium
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {viewMode === "weekly"
              ? "This week's sportsbook odds board. Compare moneyline, spread, total, and player props across books."
              : "Where the betting market disagrees with fantasy ADP. Find targets and fades for your league."}
          </p>
        </div>

        {viewMode === "weekly" ? (
          entitlementsLoading ? (
            <div
              className="p-10 text-center text-sm text-muted-foreground"
              data-testid="weekly-entitlements-loading"
            >
              Loading…
            </div>
          ) : weeklyUnlocked ? (
            <ParlayProvider>
              <WeeklyView
                board={weeklyBoard}
                loading={weeklyLoading}
                error={weeklyError}
                canRefresh={canRefreshWeekly}
                refreshing={weeklyRefreshing}
                refreshError={weeklyRefreshError}
                onRefresh={() => void refreshWeekly()}
              />
              <ParlaySlip board={weeklyBoard} />
            </ParlayProvider>
          ) : (
            <WeeklyGate />
          )
        ) : (
        <Tabs defaultValue="browser" className="w-full">
          <TabsList className="max-w-full overflow-x-auto">
            <TabsTrigger value="browser" data-testid="tab-browser">
              Player Browser
            </TabsTrigger>
            <TabsTrigger value="disagreements" data-testid="tab-disagreements">
              Disagreements
            </TabsTrigger>
            <TabsTrigger value="profile" data-testid="tab-profile" className="gap-1.5">
              Draft Profile
              <span className="hidden rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-primary sm:inline">
                CSV
              </span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="browser" className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                {POSITIONS.map((pos) => (
                  <Button
                    key={pos}
                    size="sm"
                    variant={positionFilter === pos ? "default" : "outline"}
                    className="h-8 font-bold"
                    onClick={() => setPositionFilter(pos)}
                    data-testid={`filter-${pos}`}
                  >
                    {pos}
                  </Button>
                ))}
              </div>
              <Input
                placeholder="Search player or team…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 max-w-xs"
                data-testid="search-input"
              />
              <span className="ml-auto text-xs text-muted-foreground">
                Sort: <span className="font-bold">{SORT_LABELS[sortKey]}</span>
              </span>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground" data-testid="browser-legend">
              <span className="font-bold text-foreground">Vegas FP / Rank</span>{" "}
              come from betting-market projections. The{" "}
              <span className="font-bold text-success">Value</span> column shows
              the spots Vegas ranks a player above{" "}
              <span className="text-success">(green)</span> or below{" "}
              <span className="text-destructive">(red)</span> their platform ADP.
            </p>

            {loading ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                Loading market data…
              </div>
            ) : (
              <>
                <PlayerTable
                  rows={visibleRows}
                  focusPlatform={focusPlatform}
                  otherPlatforms={otherPlatforms}
                  onRowClick={setSelected}
                  onSortClick={() =>
                    setSortKey((k) => {
                      const idx = SORT_CYCLE.indexOf(k);
                      return SORT_CYCLE[(idx + 1) % SORT_CYCLE.length];
                    })
                  }
                />
                <NoMarketList rows={noMarketRows} focusPlatform={focusPlatform} />
              </>
            )}
          </TabsContent>

          <TabsContent value="disagreements" className="mt-4">
            <Disagreements
              rows={board.players}
              focusPlatform={focusPlatform}
              tiers={tiers}
              onTiersChange={setTiers}
              onRowClick={setSelected}
            />
          </TabsContent>

          <TabsContent value="profile" className="mt-4">
            <DraftProfile props={props} datasets={datasets} />
          </TabsContent>
        </Tabs>
        )}
      </main>

      <PlayerDetail
        player={selected}
        propsPlayer={selected ? propsByKey.get(selected.playerKey) : undefined}
        focusPlatform={focusPlatform}
        onClose={() => setSelected(null)}
      />

      <FeedbackButton />
    </div>
  );
}

export default App;
