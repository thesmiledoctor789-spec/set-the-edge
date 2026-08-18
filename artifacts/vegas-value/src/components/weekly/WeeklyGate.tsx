// PREMIUM gate for the entire "This Week" experience. The mode switch stays
// visible in App; when a non-premium user selects THIS WEEK we render this
// panel INSTEAD of the weekly board (and App withholds the weekly fetch), so
// no live weekly data loads for free users. Uses the standard DraftIQu gating:
//   guest  → useAccountGate signup modal
//   free   → UpgradeModal (with weekly-scoped feature bullets)
//   premium → never sees this panel (App renders the board directly)
import { useState } from "react";
import { BarChart3, Layers, TrendingUp, Trophy } from "lucide-react";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
} from "@workspace/access";
import { Button } from "@/components/ui/button";

// Weekly-scoped upgrade bullets (spec-mandated copy). Passed to the shared
// UpgradeModal so free users see exactly what "This Week" unlocks.
export const WEEKLY_PREMIUM_FEATURES = [
  "Live weekly sportsbook lines",
  "Player props",
  "Market discrepancies",
  "Parlay builder",
] as const;

const HIGHLIGHTS = [
  {
    icon: TrendingUp,
    title: "Live weekly sportsbook lines",
    body: "Moneyline, spread, and total across DraftKings, BetMGM, and FanDuel, updated through the week.",
  },
  {
    icon: BarChart3,
    title: "Player props",
    body: "Passing, rushing, and receiving prop lines grouped by player, compared across books.",
  },
  {
    icon: Trophy,
    title: "Market discrepancies",
    body: "The week's biggest gaps between books, ranked so you can spot the sharpest edges.",
  },
  {
    icon: Layers,
    title: "Parlay builder",
    body: "Build parlays and compare the true price across sportsbooks before you bet.",
  },
] as const;

export function WeeklyGate() {
  const { isSignedIn, requireAccount, gateModal } = useAccountGate();
  const [showUpgrade, setShowUpgrade] = useState(false);

  const onUpgrade = () => {
    track(AnalyticsEvents.premiumFeatureClicked, {
      tool: "vegas-value",
      feature: "vegas-value-weekly",
    });
    // Guests must create an account first (soft gate); signed-in free users
    // get the upgrade modal with weekly-specific messaging.
    if (!isSignedIn) {
      requireAccount("vegas-value-weekly");
      return;
    }
    setShowUpgrade(true);
  };

  return (
    <div data-testid="weekly-gate" className="space-y-5">
      <div className="rounded-xl border border-primary/30 bg-primary/5 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-lg font-extrabold text-foreground">
            This Week is a Premium feature
          </h2>
          <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
            Premium
          </span>
        </div>
        <p className="mt-1.5 text-sm text-muted-foreground">
          The Season Long browser stays free. Upgrade to unlock the full weekly
          betting experience.
        </p>
        <div className="mt-4">
          <Button
            onClick={onUpgrade}
            className="font-bold"
            data-testid="weekly-gate-upgrade"
          >
            Unlock This Week
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {HIGHLIGHTS.map(({ icon: Icon, title, body }) => (
          <div
            key={title}
            className="rounded-lg border border-border/50 bg-background/40 p-4"
          >
            <div className="flex items-center gap-2">
              <Icon className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold text-foreground">{title}</h3>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{body}</p>
          </div>
        ))}
      </div>

      <UpgradeModal
        open={showUpgrade}
        onClose={() => setShowUpgrade(false)}
        feature="Weekly Vegas Value"
        features={WEEKLY_PREMIUM_FEATURES}
      />
      {gateModal}
    </div>
  );
}
