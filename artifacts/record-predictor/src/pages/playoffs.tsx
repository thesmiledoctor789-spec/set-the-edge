import { useMemo } from 'react';
import { usePicks } from '@/hooks/use-picks';
import { computeRecords, computeSeeding, buildBracket, PlayoffMatchup, getTeam } from '@/lib/season';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Info, Trophy } from 'lucide-react';

export function Playoffs() {
  const { picks, playoffPicks, setPlayoffPick } = usePicks();
  
  const bracket = useMemo(() => {
    const records = computeRecords(picks);
    const seeding = computeSeeding(picks, records);
    return buildBracket(seeding, playoffPicks);
  }, [picks, playoffPicks]);

  const allRegularSeasonPicked = useMemo(() => {
    const records = computeRecords(picks);
    return Object.values(records).every(r => r.gamesRemaining === 0);
  }, [picks]);

  return (
    <div className="flex-1 flex flex-col absolute inset-0 w-full bg-background overflow-hidden">
      {!allRegularSeasonPicked && (
        <Alert variant="default" className="m-4 max-w-2xl mx-auto shrink-0 bg-warning/10 border-warning/50 text-warning-foreground">
          <Info className="h-4 w-4 text-warning" />
          <AlertTitle>Incomplete Regular Season</AlertTitle>
          <AlertDescription className="text-xs opacity-80">
            You haven't picked all 272 regular season games yet. The playoff bracket is based on current projected standings, but might not be completely accurate.
          </AlertDescription>
        </Alert>
      )}
      
      <ScrollArea className="flex-1 w-full">
        <div className="p-8 min-w-max flex justify-center items-center min-h-full">
          <ConferenceBracket conf="AFC" bracket={bracket} playoffPicks={playoffPicks} setPick={setPlayoffPick} />
          
          <div className="flex flex-col items-center justify-center min-w-[240px] px-8">
            <Trophy className="w-14 h-14 mb-4 text-primary/50" />
            <h2 className="font-display text-2xl font-black text-primary mb-6 tracking-widest text-glow">SUPER BOWL</h2>
            <MatchupCard 
              matchup={bracket.find(m => m.round === 'SB')!} 
              pick={playoffPicks['SB']} 
              onPick={(w) => setPlayoffPick('SB', w)} 
            />
          </div>

          <ConferenceBracket conf="NFC" bracket={bracket} playoffPicks={playoffPicks} setPick={setPlayoffPick} reverse />
        </div>
      </ScrollArea>
    </div>
  );
}

function ConferenceBracket({ conf, bracket, playoffPicks, setPick, reverse }: { conf: string, bracket: PlayoffMatchup[], playoffPicks: Record<string,string>, setPick: any, reverse?: boolean }) {
  const wc = bracket.filter(m => m.conference === conf && m.round === 'WC');
  const div = bracket.filter(m => m.conference === conf && m.round === 'DIV');
  const confChamp = bracket.filter(m => m.conference === conf && m.round === 'CONF');

  const confColor = conf === 'AFC' ? 'text-red-500' : 'text-blue-500';

  const cols = [
    <RoundColumn key="wc" title="Wild Card" matchups={wc} playoffPicks={playoffPicks} setPick={setPick} />,
    <RoundColumn key="div" title="Divisional" matchups={div} playoffPicks={playoffPicks} setPick={setPick} />,
    <RoundColumn key="conf" title={`${conf} Champ`} matchups={confChamp} playoffPicks={playoffPicks} setPick={setPick} titleColor={confColor} />
  ];

  return (
    <div className="flex gap-8 items-stretch justify-center h-full py-12">
      {reverse ? cols.reverse() : cols}
    </div>
  );
}

function RoundColumn({ title, matchups, playoffPicks, setPick, titleColor }: any) {
  return (
    <div className="flex flex-col items-center justify-around gap-8 min-h-[480px]">
      <div className="flex flex-col gap-8 justify-center flex-1 w-full">
        {matchups.map((m: PlayoffMatchup) => (
          <MatchupCard key={m.id} matchup={m} pick={playoffPicks[m.id]} onPick={(w) => setPick(m.id, w)} />
        ))}
      </div>
      <h3 className={cn("text-xs font-bold uppercase tracking-widest opacity-60 mt-4", titleColor)}>{title}</h3>
    </div>
  );
}

function MatchupCard({ matchup, pick, onPick }: { matchup: PlayoffMatchup, pick?: string, onPick: (w: string) => void }) {
  const home = matchup.home ? getTeam(matchup.home) : null;
  const away = matchup.away ? getTeam(matchup.away) : null;

  return (
    <div className="flex flex-col w-52 border border-border rounded-lg overflow-hidden bg-card shadow-lg hover:border-primary/40 transition-colors">
      <TeamRow team={away} seed={matchup.awaySeed} isWinner={pick === away?.abbr} isLoser={pick && pick !== away?.abbr} onClick={() => away && onPick(away.abbr)} />
      <div className="h-px bg-border w-full" />
      <TeamRow team={home} seed={matchup.homeSeed} isWinner={pick === home?.abbr} isLoser={pick && pick !== home?.abbr} onClick={() => home && onPick(home.abbr)} />
    </div>
  );
}

function TeamRow({ team, seed, isWinner, isLoser, onClick }: any) {
  if (!team) {
    return <div className="flex items-center px-3 h-12 text-muted-foreground text-xs font-mono bg-secondary/20">TBD</div>;
  }
  return (
    <button 
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 px-3 h-12 transition-all w-full text-left relative overflow-hidden group",
        isWinner ? "bg-primary/15" : isLoser ? "opacity-30 bg-secondary/50 grayscale" : "hover:bg-secondary/80"
      )}
    >
      {isWinner && <div className="absolute inset-y-0 left-0 w-1.5 bg-primary" />}
      <span className="text-[10px] font-mono text-muted-foreground w-3 text-right shrink-0">{seed}</span>
      <div className="w-6 h-6 bg-white rounded p-0.5 shrink-0 flex items-center justify-center">
        <img src={team.logo} alt={team.abbr} className="max-w-full max-h-full" />
      </div>
      <span className={cn("text-sm font-bold truncate", isWinner ? "text-primary" : "group-hover:text-primary")}>{team.abbr}</span>
    </button>
  );
}
