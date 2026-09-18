import { useMemo } from 'react';
import { usePicks } from '@/hooks/use-picks';
import { computeRecords, computeVegasComparison, getTeam } from '@/lib/season';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Info } from 'lucide-react';
import { useWinOdds, SPORTSBOOKS } from '@/hooks/use-win-odds';
import { SportsbookOddsCell } from '@/components/sportsbook-odds';

export function Vegas() {
  const { picks } = usePicks();
  const { oddsByTeam, asOf } = useWinOdds();
  const comparison = useMemo(() => {
    const records = computeRecords(picks);
    return computeVegasComparison(records);
  }, [picks]);

  const completeCount = comparison.filter(c => c.complete).length;
  const isComplete = completeCount === 32;

  return (
    <div className="flex-1 flex flex-col absolute inset-0 w-full overflow-hidden bg-background">
      <ScrollArea className="flex-1">
        <div className="max-w-7xl mx-auto p-4 md:p-8">
          <div className="mb-8">
            <h1 className="text-4xl font-display font-black text-primary mb-3 tracking-tight">Vegas Verdicts</h1>
            <p className="text-muted-foreground text-lg">
              Compare your predictions against DraftKings preseason win totals.
            </p>
            {asOf && (
              <p className="text-sm text-muted-foreground mt-1">
                Sportsbook lines as of {asOf.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric' })}
              </p>
            )}
          </div>

          {!isComplete && (
             <Alert className="mb-6 bg-secondary border-border">
               <Info className="h-4 w-4 text-primary" />
               <AlertTitle className="text-primary font-bold">Predictions not complete</AlertTitle>
               <AlertDescription className="text-sm text-muted-foreground">
                 You've finished predictions for {completeCount} of 32 teams.
                 A verdict shows once all 17 of a team's games are picked.
               </AlertDescription>
             </Alert>
          )}

          <div className="bg-card border border-border rounded-xl shadow-xl overflow-hidden glass-panel">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left whitespace-nowrap">
                <thead className="bg-secondary/50 text-xs uppercase font-semibold text-muted-foreground border-b border-border">
                  <tr>
                    <th className="px-4 py-4">Team</th>
                    <th className="px-3 py-4 text-center">Proj W-L</th>
                    <th className="px-3 py-4 text-center">DK Total</th>
                    <th className="px-3 py-4 text-center">Verdict</th>
                    <th className="px-3 py-4 text-right">Odds</th>
                    {SPORTSBOOKS.map(book => (
                      <th key={book} className="px-2 py-4 text-center">{book}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {comparison.map(c => {
                    const t = getTeam(c.abbr);
                    const isOver = c.verdict === 'OVER';
                    const isUnder = c.verdict === 'UNDER';
                    return (
                      <tr key={c.abbr} className="hover:bg-secondary/20 transition-colors group">
                        <td className="px-4 py-3 flex items-center gap-3">
                          <div className="w-8 h-8 bg-white rounded-md p-1 flex items-center justify-center shrink-0 shadow-sm">
                            <img src={t.logo} alt={t.abbr} className="max-w-full max-h-full" />
                          </div>
                          <span className="font-sans font-bold text-base group-hover:text-primary transition-colors">{t.name}</span>
                        </td>
                        <td className="px-3 py-3 text-center text-base">
                          {c.wins}-{c.losses}{c.ties ? `-${c.ties}` : ''}
                        </td>
                        <td className="px-3 py-3 text-center text-muted-foreground text-base">
                          {c.winTotal}
                        </td>
                        <td className="px-3 py-3 text-center">
                          {!c.complete ? (
                            <span className="text-muted-foreground/50 text-xs uppercase tracking-widest font-sans">Incomplete</span>
                          ) : (
                            <span className={cn(
                              "px-3 py-1.5 rounded-md font-bold text-xs uppercase tracking-widest font-sans",
                              isOver ? "bg-success/20 text-success border border-success/30" : 
                              isUnder ? "bg-destructive/20 text-destructive border border-destructive/30" : 
                              "bg-warning/20 text-warning border border-warning/30"
                            )}>
                              {c.verdict}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right text-sm">
                          {!c.complete ? <span className="text-muted-foreground/30">-</span> : (
                            <span className={cn(
                              "font-bold",
                              c.verdict === 'OVER' ? 'text-success' : c.verdict === 'UNDER' ? 'text-destructive' : 'text-warning'
                            )}>
                              {c.verdict === 'OVER' ? c.overOdds : c.verdict === 'UNDER' ? c.underOdds : 'PUSH'}
                            </span>
                          )}
                        </td>
                        {SPORTSBOOKS.map(book => (
                          <SportsbookOddsCell key={book} odds={oddsByTeam[t.name]} book={book} />
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
