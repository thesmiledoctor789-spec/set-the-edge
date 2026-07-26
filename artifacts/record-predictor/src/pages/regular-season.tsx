import { useState, useMemo } from 'react';
import { usePicks } from '@/hooks/use-picks';
import { gamesForWeek, getTeam, computeRecords, computeDivisionStandings } from '@/lib/season';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight, Check } from 'lucide-react';
import { TeamInfo, ScheduledGame } from '@/data/season2026';

export function RegularSeason() {
  const [week, setWeek] = useState(1);
  const { picks, setPick } = usePicks();

  const games = useMemo(() => gamesForWeek(week), [week]);

  const isWeekComplete = (w: number) => {
    return gamesForWeek(w).every(g => picks[g.id]);
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row overflow-hidden absolute inset-0 w-full">
      {/* Schedule Column */}
      <div className="flex-1 min-w-0 flex flex-col border-r border-border bg-background">
        <div className="flex items-center justify-between border-b border-border p-2 bg-card/50">
          <Button variant="ghost" size="icon" onClick={() => setWeek(w => Math.max(1, w - 1))} disabled={week === 1}>
            <ChevronLeft className="w-5 h-5" />
          </Button>
          <div className="flex gap-1 overflow-x-auto no-scrollbar mx-2">
            {Array.from({ length: 18 }, (_, i) => i + 1).map(w => {
              const complete = isWeekComplete(w);
              return (
                <button 
                  key={w} 
                  onClick={() => setWeek(w)}
                  className={cn(
                    "px-3 py-1.5 text-sm font-semibold rounded-md transition-colors whitespace-nowrap flex items-center gap-1.5", 
                    week === w ? "bg-primary text-primary-foreground" : "hover:bg-secondary text-muted-foreground",
                    complete && week !== w && "text-primary/70"
                  )}
                >
                  Week {w}
                  {complete && <Check className="w-3.5 h-3.5" />}
                </button>
              );
            })}
          </div>
          <Button variant="ghost" size="icon" onClick={() => setWeek(w => Math.min(18, w + 1))} disabled={week === 18}>
            <ChevronRight className="w-5 h-5" />
          </Button>
        </div>
        
        <ScrollArea className="flex-1">
          <div className="p-4 md:p-6 lg:p-8">
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 max-w-5xl mx-auto">
              {games.map(g => (
                <GameCard key={g.id} game={g} pick={picks[g.id]} onPick={(w) => setPick(g.id, w)} />
              ))}
            </div>
          </div>
        </ScrollArea>
      </div>

      {/* Standings Column */}
      <div className="w-full lg:w-[350px] xl:w-[450px] flex flex-col bg-card/30">
        <StandingsPanel picks={picks} />
      </div>
    </div>
  );
}

function GameCard({ game, pick, onPick }: { game: ScheduledGame, pick?: string, onPick: (winner: string) => void }) {
  const home = getTeam(game.home);
  const away = getTeam(game.away);
  
  const d = new Date(game.date);
  const day = d.toLocaleDateString('en-US', { weekday: 'short' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  
  return (
    <div className="flex flex-col border border-border rounded-xl overflow-hidden bg-card transition-all hover:border-primary/50 shadow-sm">
      <div className="bg-secondary/30 px-3 py-1.5 flex justify-between items-center border-b border-border">
        <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-widest">{day} {time}</span>
        {pick && <span className="text-[10px] font-bold text-primary tracking-widest uppercase">Picked</span>}
      </div>
      <div className="flex">
        <TeamButton team={away} isWinner={pick === away.abbr} isLoser={pick === home.abbr} onClick={() => onPick(away.abbr)} />
        <div className="flex items-center justify-center w-8 bg-secondary/20 text-[10px] font-black text-muted-foreground border-x border-border">@</div>
        <TeamButton team={home} isWinner={pick === home.abbr} isLoser={pick === away.abbr} onClick={() => onPick(home.abbr)} />
      </div>
    </div>
  );
}

function TeamButton({ team, isWinner, isLoser, onClick }: { team: TeamInfo, isWinner: boolean, isLoser: boolean, onClick: () => void }) {
  return (
    <button 
      onClick={onClick}
      className={cn(
        "flex-1 flex items-center gap-3 p-3 transition-all relative overflow-hidden group",
        isWinner ? "bg-primary/10" : isLoser ? "opacity-50 grayscale bg-secondary/20" : "hover:bg-secondary/50"
      )}
    >
      {isWinner && <div className="absolute inset-0 border-2 border-primary rounded-b-md" />}
      <div className="w-10 h-10 flex items-center justify-center bg-white rounded-md p-1 shadow-sm shrink-0">
        <img src={team.logo} alt={team.abbr} className="max-w-full max-h-full object-contain" />
      </div>
      <div className="flex flex-col items-start text-left overflow-hidden">
        <span className={cn("text-base font-bold leading-tight truncate w-full", isWinner ? "text-primary" : "text-foreground group-hover:text-primary")}>{team.abbr}</span>
        <span className="text-xs text-muted-foreground truncate w-full">{team.short}</span>
      </div>
    </button>
  );
}

function StandingsPanel({ picks }: { picks: Record<string, string> }) {
  const records = useMemo(() => computeRecords(picks), [picks]);
  const standings = useMemo(() => computeDivisionStandings(picks, records), [picks, records]);

  return (
    <div className="flex flex-col h-full border-l border-border bg-card/50">
      <div className="p-4 border-b border-border bg-card/80 backdrop-blur-sm sticky top-0 z-10">
        <h2 className="font-display text-xl font-bold tracking-tight">Live Standings</h2>
      </div>
      <ScrollArea className="flex-1">
        <div className="p-4 space-y-8">
          {['AFC', 'NFC'].map(conf => (
            <div key={conf} className="space-y-4">
              <h3 className={cn(
                "font-display text-2xl font-black tracking-tight border-b-2 pb-2",
                conf === 'AFC' ? "text-red-500 border-red-500/20" : "text-blue-500 border-blue-500/20"
              )}>
                {conf}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-1 gap-4">
                {standings.filter(s => s.conference === conf).map(div => (
                  <div key={div.division} className="bg-background border border-border rounded-lg overflow-hidden shadow-sm">
                    <div className="bg-secondary/50 px-3 py-1.5 text-xs font-bold text-muted-foreground tracking-wider uppercase border-b border-border flex justify-between">
                      <span>{conf} {div.division}</span>
                      <span>W-L</span>
                    </div>
                    <div className="divide-y divide-border">
                      {div.teams.map((abbr, i) => {
                        const t = getTeam(abbr);
                        const r = records[abbr];
                        return (
                          <div key={abbr} className="flex items-center justify-between px-3 py-2 hover:bg-secondary/20 transition-colors">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-mono text-muted-foreground w-3 text-right">{i + 1}</span>
                              <div className="w-6 h-6 bg-white rounded-sm p-0.5 flex items-center justify-center shrink-0">
                                <img src={t.logo} alt={t.abbr} className="max-w-full max-h-full" />
                              </div>
                              <span className="text-sm font-semibold">{t.abbr}</span>
                            </div>
                            <span className="text-sm font-mono font-medium">
                              {r.wins}-{r.losses}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
