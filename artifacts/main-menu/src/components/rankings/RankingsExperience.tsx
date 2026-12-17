import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { UpgradeModal, useEntitlements, CUSTOM_RANKINGS_BENEFITS } from "@workspace/access";
import { getListRankingSetsQueryKey } from "@workspace/api-client-react";
import { AlertCircle, Lock, ListOrdered } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MarketRankings } from "./MarketRankings";
import { RankingsWorkspace } from "./RankingsWorkspace";

type View = "market" | "mine";

const LIST_PREFIX = getListRankingSetsQueryKey()[0];

/** Matches the set list and every per-set key (`/api/rankings/sets/:id...`); never the baseline. */
export function isCustomRankingsQuery(query: { queryKey: readonly unknown[] }): boolean {
  const head = query.queryKey[0];
  return typeof head === "string" && (head === LIST_PREFIX || head.startsWith(`${LIST_PREFIX}/`));
}

/**
 * Free: Set the Edge Market Rankings. Premium: plus the custom ranking workspace.
 * Losing Premium unmounts custom UI and drops cached custom data client-side only
 * (server data is never deleted).
 */
export function RankingsExperience() {
  const queryClient = useQueryClient();
  const { isLoading, isError, canAccess, refetch } = useEntitlements();
  // Fail closed: only an explicit verified `true` grants access (errors => false).
  const canCustomize = !isError && canAccess("customRankings");
  const canCustomizeRef = useRef(canCustomize);
  canCustomizeRef.current = canCustomize;
  // Premium users land on their workspace by default; free users on the market.
  const [view, setView] = useState<View | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  useEffect(() => {
    if (isLoading || canCustomize) return;
    const predicate = isCustomRankingsQuery;
    setView(null);
    void Promise.resolve(queryClient.cancelQueries({ predicate })).finally(() => {
      // Skip removal if access was restored while cancellation was in flight.
      if (!canCustomizeRef.current) queryClient.removeQueries({ predicate });
    });
  }, [canCustomize, isLoading, queryClient]);

  const showMine = (view ?? "mine") === "mine" && canCustomize;

  return (
    <section className="w-full">
      <div className="mx-auto w-full max-w-6xl px-4 pt-8 sm:px-6">
        <div role="tablist" aria-label="Rankings view" className="inline-flex rounded-lg border border-border/50 bg-card/50 p-1">
          <Button role="tab" size="sm" aria-selected={!showMine} variant={!showMine ? "default" : "ghost"} onClick={() => setView("market")}>
            Market Rankings
          </Button>
          <Button
            role="tab"
            size="sm"
            aria-selected={showMine}
            variant={showMine ? "default" : "ghost"}
            disabled={isLoading}
            onClick={() => (canCustomize ? setView("mine") : setUpgradeOpen(true))}
          >
            {!canCustomize && !isLoading && <Lock className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
            My Rankings
          </Button>
        </div>
      </div>

      {isError && (
        <div role="alert" className="mx-auto mt-4 flex w-full max-w-6xl items-center gap-3 px-4 text-sm text-muted-foreground sm:px-6">
          <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
          <span>We couldn't verify your plan, so custom rankings are hidden for now.</span>
          <Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
        </div>
      )}

      {showMine ? (
        <RankingsWorkspace />
      ) : (
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
          <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-primary">Player Rankings</p>
              <h1 className="font-display text-3xl font-bold sm:text-4xl">Set the Edge Market Rankings</h1>
              <p className="mt-2 max-w-2xl text-muted-foreground">The current Stats Guy market, ranked and ready to use.</p>
            </div>
            {isLoading ? (
              <Skeleton className="h-9 w-48" />
            ) : !canCustomize && !isError ? (
              <Button variant="outline" onClick={() => setUpgradeOpen(true)} data-testid="button-customize-rankings">
                <ListOrdered className="mr-2 h-4 w-4" /> Build your own rankings
              </Button>
            ) : null}
          </header>
          <MarketRankings />
        </div>
      )}

      <UpgradeModal open={upgradeOpen && !canCustomize} onClose={() => setUpgradeOpen(false)} feature="Custom Player Rankings" features={CUSTOM_RANKINGS_BENEFITS} />
    </section>
  );
}
