import { League } from "@/lib/league";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { CheckCircle2, User, LayoutGrid, Calculator } from "lucide-react";
import { Button } from "@/components/ui/button";

interface LeagueSummaryProps {
  league: League;
  onReset: () => void;
}

export function LeagueSummary({ league, onReset }: LeagueSummaryProps) {
  const activeRosterSize = 
    league.qbSlots + 
    league.rbSlots + 
    league.wrSlots + 
    league.teSlots + 
    league.flexSlots +
    league.kSlots +
    league.defSlots; // Superflex changes flex eligibility (QB allowed); it does not add a slot.
  
  const totalRosterSize = activeRosterSize + league.benchSpots;

  return (
    <Card className="glass-panel border-success/30 bg-success/5 animate-in slide-in-from-bottom-8 fade-in duration-700">
      <CardHeader className="pb-3 border-b border-border/50 bg-background/50">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <CheckCircle2 className="h-5 w-5 text-success" />
              <CardTitle className="text-xl text-foreground font-display font-bold tracking-tight">
                League Created Successfully
              </CardTitle>
            </div>
            <CardDescription className="text-foreground/80 font-medium text-base ml-7">
              {league.name}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={onReset} className="border-border hover:bg-secondary">
            Dismiss
          </Button>
        </div>
      </CardHeader>
      
      <CardContent className="pt-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-8">
          
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-primary font-semibold border-b border-border/50 pb-2">
              <User className="h-4 w-4" />
              Format
            </div>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Teams</div>
                <div className="font-bold text-lg font-display">{league.size}</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Scoring</div>
                <div className="font-bold text-lg font-display">{league.scoring}</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Roster Size</div>
                <div className="font-bold text-lg font-display">{totalRosterSize} <span className="text-sm font-sans text-muted-foreground font-normal">({activeRosterSize} active, {league.benchSpots} bench)</span></div>
              </div>
            </div>
          </div>
          
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-primary font-semibold border-b border-border/50 pb-2">
              <LayoutGrid className="h-4 w-4" />
              Starting Lineup
            </div>
            <div className="flex flex-wrap gap-2">
              {league.qbSlots > 0 && (
                <div className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2.5 py-1 text-sm font-semibold">
                  <span className="text-pos-qb">{league.qbSlots}</span> QB
                </div>
              )}
              {league.rbSlots > 0 && (
                <div className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2.5 py-1 text-sm font-semibold">
                  <span className="text-pos-rb">{league.rbSlots}</span> RB
                </div>
              )}
              {league.wrSlots > 0 && (
                <div className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2.5 py-1 text-sm font-semibold">
                  <span className="text-pos-wr">{league.wrSlots}</span> WR
                </div>
              )}
              {league.teSlots > 0 && (
                <div className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2.5 py-1 text-sm font-semibold">
                  <span className="text-pos-te">{league.teSlots}</span> TE
                </div>
              )}
              {league.flexSlots > 0 && (
                <div className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2.5 py-1 text-sm font-semibold">
                  <span className="text-muted-foreground">{league.flexSlots}</span> FLEX
                </div>
              )}
              {league.kSlots > 0 && (
                <div className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2.5 py-1 text-sm font-semibold">
                  <span className="text-muted-foreground">{league.kSlots}</span> K
                </div>
              )}
              {league.defSlots > 0 && (
                <div className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2.5 py-1 text-sm font-semibold">
                  <span className="text-muted-foreground">{league.defSlots}</span> DST
                </div>
              )}
              {league.superflex && (
                <div className="flex items-center gap-1.5 bg-primary/10 border border-primary/30 text-primary rounded-md px-2.5 py-1 text-sm font-semibold">
                  SUPERFLEX
                </div>
              )}
            </div>
          </div>
          
          <div className="space-y-4 md:col-span-2">
            <div className="flex items-center gap-2 text-primary font-semibold border-b border-border/50 pb-2">
              <Calculator className="h-4 w-4" />
              Scoring Details
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm bg-background/40 p-4 rounded-lg border border-border/30">
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Pass TD</div>
                <div className="font-semibold">{league.passingTds} pts</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Pass Yds</div>
                <div className="font-semibold">1 pt / {league.passingYards} yds</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Rush Yds</div>
                <div className="font-semibold">1 pt / {league.rushYards} yds</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Rec Yds</div>
                <div className="font-semibold">1 pt / {league.receivingYards} yds</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Per Rec</div>
                <div className="font-semibold">{league.receptionPoints} pts</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Rush TD</div>
                <div className="font-semibold">{league.rushingTds} pts</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Rec TD</div>
                <div className="font-semibold">{league.receivingTds} pts</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">INT</div>
                <div className="font-semibold">{league.interceptions} pts</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">Fum Lost</div>
                <div className="font-semibold">{league.fumblesLost} pts</div>
              </div>
              {league.tePremium && (
                <div>
                  <div className="text-muted-foreground text-xs uppercase tracking-wider mb-1">TE Per Rec</div>
                  <div className="font-semibold text-primary">
                    {league.receptionPoints + league.tePremiumBonus} pts
                  </div>
                </div>
              )}
            </div>
          </div>
          
        </div>
      </CardContent>
    </Card>
  );
}
