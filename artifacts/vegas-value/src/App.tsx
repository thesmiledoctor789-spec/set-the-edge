import { ArrowLeft } from "lucide-react";
import { BrandHeader, BrandIdentity } from "@workspace/brand";
import { BetaBadge, FeedbackButton, useEntitlements } from "@workspace/access";
import { useWeeklyBoard } from "@/hooks/useWeeklyBoard";
import { useWeeklyAdminRefresh } from "@/hooks/useWeeklyAdminRefresh";
import { WeeklyView } from "@/components/weekly/WeeklyView";
import { WeeklyGate } from "@/components/weekly/WeeklyGate";
import { ParlaySlip } from "@/components/weekly/parlay/ParlaySlip";
import { ParlayProvider } from "@/hooks/useParlay";

function App() {
  const { isPremium, isLoading: entitlementsLoading } = useEntitlements();
  const weeklyUnlocked = isPremium;
  const {
    data: weeklyBoard,
    loading: weeklyLoading,
    error: weeklyError,
    refetch: refetchWeeklyBoard,
  } = useWeeklyBoard(weeklyUnlocked);
  const {
    isAdmin: canRefreshWeekly,
    refreshing: weeklyRefreshing,
    error: weeklyRefreshError,
    refresh: refreshWeekly,
  } = useWeeklyAdminRefresh(refetchWeeklyBoard, weeklyUnlocked);

  return (
    <div className="flex min-h-screen flex-col bg-background selection:bg-primary/30">
      <BrandHeader variant="tool">
        <a href="/" className="brand-identity" title="Set the Edge home">
          <BrandIdentity
            variant="tool"
            wordmark="responsive"
            badge={<BetaBadge />}
          />
        </a>
        <nav className="brand-nav" aria-label="Tool navigation">
          <a href="/" className="brand-nav__link">
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">All tools</span>
          </a>
        </nav>
      </BrandHeader>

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
            This week's sportsbook odds board. Compare moneyline, spread, total,
            and player props across books.
          </p>
        </div>

        {entitlementsLoading ? (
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
        )}
      </main>

      <FeedbackButton />
    </div>
  );
}

export default App;