import { RecommendationData } from "@/components/draft/useRecommendations";
import { Button } from "@/components/ui/button";
import { factorLabel, topReasons } from "@/lib/room/presentation";

export function VideoRecommendation({ data, onTake }: { data: RecommendationData, onTake: (id: string) => void }) {
  if (data.status !== "ready" || data.evaluations.length === 0) {
    return (
      <div className="h-[280px] border border-border/50 rounded-xl bg-background/50 glass-panel flex items-center justify-center shadow-sm shrink-0">
        <span className="text-muted-foreground font-bold uppercase tracking-widest text-[10px] animate-pulse">Analyzing Market...</span>
      </div>
    );
  }

  const top = data.evaluations[0];
  const reasons = topReasons(top).slice(0, 4);

  return (
    <div className="flex flex-col border-2 border-primary/40 bg-primary/5 rounded-xl overflow-hidden shadow-xl relative shrink-0" data-testid="video-recommendation">
      <div className="absolute inset-0 bg-gradient-to-b from-primary/10 to-transparent pointer-events-none" />
      <div className="bg-background/80 backdrop-blur-md px-4 py-3 border-b border-border/50 flex justify-between items-center relative z-10">
        <span className="text-primary font-bold text-[10px] uppercase tracking-widest flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
          DraftIQu Engine Recommendation
        </span>
      </div>
      <div className="p-5 flex flex-col gap-5 relative z-10">
        <div>
          <h2 className="text-3xl font-display font-extrabold text-foreground tracking-tight leading-none mb-1.5 truncate" title={top.name} data-testid="video-recommended-player">{top.name}</h2>
          <div className="flex items-center gap-3 text-sm font-bold uppercase tracking-wider">
            <span className={`text-pos-${top.position.toLowerCase()}`}>{top.position}</span>
            <span className="text-muted-foreground text-[11px]">{top.inputs.lineupRole}</span>
          </div>
        </div>
        
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="bg-background/60 p-3 rounded-lg border border-border/50 shadow-inner flex flex-col justify-center">
            <div className="text-muted-foreground text-[9px] uppercase tracking-widest font-bold mb-0.5">Yahoo ADP</div>
            <div className="text-xl font-mono text-foreground font-bold leading-none">{top.adp >= 999 ? "—" : top.adp.toFixed(1)}</div>
          </div>
          <div className="bg-background/60 p-3 rounded-lg border border-border/50 shadow-inner flex flex-col justify-center">
            <div className="text-muted-foreground text-[9px] uppercase tracking-widest font-bold mb-0.5">DraftIQu Rank</div>
            <div className="text-xl font-mono text-foreground font-bold leading-none">#{top.inputs.overallRank}</div>
          </div>
          <div className="bg-background/60 p-3 rounded-lg border border-border/50 shadow-inner flex flex-col justify-center">
            <div className="text-muted-foreground text-[9px] uppercase tracking-widest font-bold mb-0.5">DraftIQu Value</div>
            <div className="text-xl font-mono text-foreground font-bold leading-none">{top.inputs.fantasyPoints.toFixed(1)}</div>
          </div>
          <div className="bg-background/60 p-3 rounded-lg border border-border/50 shadow-inner flex flex-col justify-center">
            <div className="text-muted-foreground text-[9px] uppercase tracking-widest font-bold mb-0.5">Availability</div>
            <div className="text-xl font-mono text-foreground font-bold leading-none">{Math.round(top.inputs.chanceAvailable * 100)}%</div>
          </div>
        </div>

        <div>
          <p className="mb-2 text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Why DraftIQu likes this pick</p>
          <ul className="space-y-1.5">
            {reasons.map((reason, index) => (
              <li key={`${reason.component}-${index}`} className="text-xs font-medium text-foreground/85">
                <span className="mr-2 text-primary">+</span>{factorLabel(reason)}
              </li>
            ))}
          </ul>
        </div>

        <Button 
          size="lg"
          onClick={() => onTake(top.playerId)}
          className="h-auto min-h-12 w-full whitespace-normal break-words rounded-lg px-3 py-3 text-center text-sm font-bold uppercase leading-tight tracking-wide shadow-[0_0_15px_rgba(var(--primary),0.2)] transition-shadow hover:shadow-[0_0_25px_rgba(var(--primary),0.4)] sm:text-base"
          data-testid="video-take-recommended"
        >
          Take Recommended Player
        </Button>
      </div>
    </div>
  );
}
