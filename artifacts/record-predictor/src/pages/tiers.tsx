import { useMemo } from 'react';
import { usePicks } from '@/hooks/use-picks';
import { computeRecords, computeTiers, getTeam } from '@/lib/season';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { UpgradePrompt, useEntitlements } from '@workspace/access';

function PremiumAnalysisPrompt() {
  const { entitlements, isSignedIn, isPremium, isFounder, isLoading } =
    useEntitlements();

  if (
    isLoading ||
    (isSignedIn && !entitlements) ||
    isPremium ||
    isFounder
  ) {
    return null;
  }

  return (
    <section
      className="mx-auto mb-12 max-w-3xl"
      aria-label="Set the Edge Premium"
      data-testid="record-predictor-premium-entry"
    >
      <UpgradePrompt
        title="Explore deeper season analysis"
        description="Discover Set the Edge Premium and its focus on advanced analysis. Keep using the Season Record Predictor as you do today."
        href="/premium"
        ctaLabel="Explore Premium"
        className="border-amber-400/20 bg-card/80 shadow-sm [&_h3]:text-sm [&_p]:text-xs [&_a]:mt-3 [&_a]:py-1.5"
      />
    </section>
  );
}

export function Tiers() {
  const { picks } = usePicks();
  const tiers = useMemo(() => {
    const records = computeRecords(picks);
    return computeTiers(records);
  }, [picks]);

  const colors = [
    "bg-amber-500/10 border-amber-500/30 text-amber-500 shadow-amber-500/10",
    "bg-emerald-500/10 border-emerald-500/30 text-emerald-500 shadow-emerald-500/10",
    "bg-blue-500/10 border-blue-500/30 text-blue-500 shadow-blue-500/10",
    "bg-purple-500/10 border-purple-500/30 text-purple-500 shadow-purple-500/10",
    "bg-red-500/10 border-red-500/30 text-red-500 shadow-red-500/10"
  ];

  const records = useMemo(() => computeRecords(picks), [picks]);

  return (
    <div className="flex-1 flex flex-col absolute inset-0 w-full overflow-hidden bg-background">
      <ScrollArea className="flex-1">
        <div className="max-w-6xl mx-auto p-4 md:p-8">
          <div className="mb-10 text-center">
            <h1 className="text-4xl font-display font-black text-primary mb-3 tracking-tight">Season Tiers</h1>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              Teams grouped by their projected final win totals.
            </p>
          </div>
          
          <div className="space-y-8 pb-12">
            {tiers.map((tier, idx) => (
              <div key={tier.label} className="bg-card border border-border rounded-xl p-6 shadow-xl relative overflow-hidden glass-panel">
                <div className="absolute top-0 left-0 w-1 h-full bg-gradient-to-b from-transparent via-primary/50 to-transparent" />
                
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-6">
                  <h2 className={cn("text-xl font-display font-black tracking-tight px-4 py-1.5 rounded-lg border shadow-sm", colors[idx])}>
                    {tier.label}
                  </h2>
                  <div className="h-px flex-1 bg-border hidden sm:block" />
                  <span className="text-sm font-mono text-muted-foreground bg-secondary/50 px-3 py-1 rounded-full">
                    {tier.teams.length} teams
                  </span>
                </div>
                
                {tier.teams.length === 0 ? (
                  <div className="text-muted-foreground text-sm italic py-8 text-center border-2 border-dashed border-border rounded-xl bg-background/50">
                    No teams projected for this tier.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-4">
                    {tier.teams.map(abbr => {
                      const t = getTeam(abbr);
                      return (
                        <div key={abbr} className="group flex flex-col items-center p-4 border border-border rounded-xl bg-background shadow-sm hover:border-primary hover:shadow-primary/20 transition-all cursor-default">
                          <div className="w-14 h-14 bg-white rounded-lg p-1.5 mb-3 shadow-sm group-hover:scale-110 transition-transform duration-300">
                            <img src={t.logo} alt={t.abbr} className="max-w-full max-h-full object-contain" />
                          </div>
                          <span className="font-bold text-sm group-hover:text-primary transition-colors">{t.abbr}</span>
                          <span className="text-xs font-mono text-muted-foreground mt-1 bg-secondary/50 px-2 py-0.5 rounded">
                            {records[abbr].wins}-{records[abbr].losses}{records[abbr].ties ? `-${records[abbr].ties}` : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
          <PremiumAnalysisPrompt />
        </div>
      </ScrollArea>
    </div>
  );
}
