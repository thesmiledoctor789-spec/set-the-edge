import React from "react";
import { PowerRankingConfiguration } from "@workspace/api-client-react";
import { Info } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

export function MethodologyPanel({ configuration }: { configuration: PowerRankingConfiguration }) {
  const w = configuration.weights;

  const formatWeight = (val: number) => {
    if (val <= 1) return (val * 100).toFixed(0);
    return val.toFixed(0);
  };

  return (
    <Card className="mt-8 border-border/50 bg-card/50 shadow-sm">
      <CardHeader className="bg-muted/20 border-b border-border/50 pb-4">
        <CardTitle className="text-sm font-bold flex items-center gap-2 uppercase tracking-widest text-muted-foreground">
          <Info className="h-4 w-4" />
          Methodology & Transparency
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-2 px-6">
        <Accordion type="single" collapsible className="w-full">

          <AccordionItem value="overview" className="border-border/50">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline hover:text-primary">What is DraftIQu Power Score?</AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-4 leading-relaxed pb-4">
              <p>
                The DraftIQu Power Score is a league-relative, deterministic calculation that evaluates your team's true strength. Rather than relying on simple win/loss records or subjective human ranking, it normalizes and weights six objective factors against your league mates.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
                <div className="bg-background border border-border/50 rounded-md p-4">
                  <div className="font-semibold text-foreground text-[11px] mb-1.5 uppercase tracking-wider flex justify-between">
                    <span>Starting Roster</span>
                    <span className="text-primary">{formatWeight(w.startingRosterValue)}%</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-tight">Optimized starting lineup market value, excluding K/DEF valuations.</p>
                </div>
                <div className="bg-background border border-border/50 rounded-md p-4">
                  <div className="font-semibold text-foreground text-[11px] mb-1.5 uppercase tracking-wider flex justify-between">
                    <span>Record</span>
                    <span className="text-primary">{formatWeight(w.record)}%</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-tight">Current win percentage in the standings.</p>
                </div>
                <div className="bg-background border border-border/50 rounded-md p-4">
                  <div className="font-semibold text-foreground text-[11px] mb-1.5 uppercase tracking-wider flex justify-between">
                    <span>Points For</span>
                    <span className="text-primary">{formatWeight(w.pointsFor)}%</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-tight">Total season points scored.</p>
                </div>
                <div className="bg-background border border-border/50 rounded-md p-4">
                  <div className="font-semibold text-foreground text-[11px] mb-1.5 uppercase tracking-wider flex justify-between">
                    <span>Strength of Schedule</span>
                    <span className="text-primary">{formatWeight(w.strengthOfSchedule)}%</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-tight">Average of opponents' season points for in completed matchups.</p>
                </div>
                <div className="bg-background border border-border/50 rounded-md p-4">
                  <div className="font-semibold text-foreground text-[11px] mb-1.5 uppercase tracking-wider flex justify-between">
                    <span>Points Against</span>
                    <span className="text-primary">{formatWeight(w.pointsAgainst)}%</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-tight">Total points scored against your team (inverted: lower is better).</p>
                </div>
                <div className="bg-background border border-border/50 rounded-md p-4">
                  <div className="font-semibold text-foreground text-[11px] mb-1.5 uppercase tracking-wider flex justify-between">
                    <span>Bench Value</span>
                    <span className="text-primary">{formatWeight(w.benchValue)}%</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-tight">Market value of bench players, proving depth.</p>
                </div>
              </div>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="normalization" className="border-border/50">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline hover:text-primary">League-Relative Normalization</AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-4 leading-relaxed pb-4">
              <p>
                Each available component is normalized from 0 to 100 relative to the teams in your league. When all teams have the same value, that component receives 50. Power Score is the weighted sum of the six normalized components, not a percentile or win probability.
              </p>
              <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                <li><strong className="text-foreground">Scale:</strong> {configuration.normalization.scaleMin} to {configuration.normalization.scaleMax}</li>
                <li><strong className="text-foreground">Method:</strong> {configuration.normalization.method}</li>
                <li><strong className="text-foreground">Missing Data:</strong> Required missing components block the final score and rank; weights are never redistributed. The calculation layer treats valid-identity players absent from the selected Stats Guy format as $0/non-factors. This does not replace a missing or incompatible market-value snapshot.</li>
                <li><strong className="text-foreground">Points Against Inversion:</strong> Unlike Points For where higher is better, Points Against is inverted so having fewer points scored against you results in a higher normalized score.</li>
              </ul>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="market-values" className="border-border/50">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline hover:text-primary">Market Values (Stats Guy Fantasy)</AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-4 leading-relaxed pb-4">
              <p>
                Player market valuations are securely sourced from <strong className="text-foreground">Stats Guy Fantasy</strong>. DraftIQu does not invent its own player values. The external values are strictly assigned by canonical player ID to your roster.
              </p>
              <p>
                The optimizer identifies the highest-value legal starting lineup for your league's settings. Bench value is the market value of eligible roster players outside that optimal lineup. Kickers and defenses are excluded from market valuation but remain part of legal lineup optimization where required.
              </p>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="sos" className="border-transparent">
            <AccordionTrigger className="text-sm font-semibold hover:no-underline hover:text-primary">Strength of Schedule (SOS) Definition</AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground space-y-4 leading-relaxed pb-4">
              <p>
                Strength of Schedule calculates how difficult your path has been.
                Rather than using individual weekly matchup scores, DraftIQu SOS is the arithmetic mean of opponents' persisted <strong className="text-foreground">season Points For</strong> across qualifying completed matchups.
              </p>
              <p data-testid="sos-methodology">{configuration.sosDefinition}</p>
              <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                <li>Opponents played twice count twice in the arithmetic mean.</li>
                <li>Only fully completed, unambiguous two-team matchups are eligible.</li>
                <li>Effective completion is derived during the calculation under DraftIQu's policy, not from a Sleeper completion flag.</li>
                <li>A malformed finalized matchup or missing opponent PF invalidates the affected SOS sample; it is not silently dropped.</li>
              </ul>
            </AccordionContent>
          </AccordionItem>

        </Accordion>
      </CardContent>
    </Card>
  );
}
