import { useMemo } from 'react';
import { usePicks } from '@/hooks/use-picks';
import { computeRecords, computeSeeding, buildBracket, PlayoffMatchup, getTeam, ConferenceSeeding } from '@/lib/season';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Info } from 'lucide-react';

export function Playoffs() {
  const { picks, playoffPicks, setPlayoffPick } = usePicks();
  
  const records = useMemo(() => computeRecords(picks), [picks]);
  const seeding = useMemo(() => computeSeeding(picks, records), [picks, records]);
  
  const bracket = useMemo(() => {
    return buildBracket(seeding, playoffPicks);
  }, [seeding, playoffPicks]);

  const allRegularSeasonPicked = useMemo(() => {
    return Object.values(records).every(r => r.gamesRemaining === 0);
  }, [records]);

  const wc = bracket.filter(m => m.round === 'WC');
  const div = bracket.filter(m => m.round === 'DIV');
  const conf = bracket.filter(m => m.round === 'CONF');
  const sb = bracket.find(m => m.round === 'SB');

  return (
    <div className="flex-1 flex flex-col absolute inset-0 w-full bg-background overflow-hidden">
      <ScrollArea className="flex-1 w-full">
        <div className="p-4 md:p-8 max-w-5xl mx-auto flex flex-col">
          {!allRegularSeasonPicked && (
            <Alert variant="default" className="mb-6 shrink-0 bg-warning/10 border-warning/50 text-warning-foreground">
              <Info className="h-4 w-4 text-warning" />
              <AlertTitle>Incomplete Regular Season</AlertTitle>
              <AlertDescription className="text-xs opacity-80">
                You haven't picked all 272 regular season games yet. The playoff bracket is based on current projected standings, but might not be completely accurate.
              </AlertDescription>
            </Alert>
          )}

          <div className="text-center mb-10">
            <h1 className="text-3xl md:text-4xl font-display font-black text-primary tracking-tight">Playoff Bracket</h1>
            <p className="text-sm md:text-base text-muted-foreground mt-2">Select the teams which are likely to win their respective rounds.</p>
          </div>

          <div className="flex flex-col gap-8 md:gap-10">
            {/* Conference Headers */}
            <div className="flex pt-2">
              <div className="flex-1 flex items-center justify-center border-b-[3px] border-red-500 pb-3">
                <span className="text-2xl font-display font-black tracking-widest text-red-500 drop-shadow-sm">AFC</span>
              </div>
              <div className="w-4 md:w-8 shrink-0" />
              <div className="flex-1 flex items-center justify-center border-b-[3px] border-blue-500 pb-3">
                <span className="text-2xl font-display font-black tracking-widest text-blue-500 drop-shadow-sm">NFC</span>
              </div>
            </div>

            <RoundSection title="Wild Card Round">
              <RoundMatchups matchups={wc} playoffPicks={playoffPicks} setPick={setPlayoffPick} seeding={seeding} />
            </RoundSection>

            <RoundSection title="Divisional Playoffs">
              <RoundMatchups matchups={div} playoffPicks={playoffPicks} setPick={setPlayoffPick} seeding={seeding} />
            </RoundSection>

            <RoundSection title="Conference Championships">
              <RoundMatchups matchups={conf} playoffPicks={playoffPicks} setPick={setPlayoffPick} seeding={seeding} />
            </RoundSection>

            <RoundSection title="Super Bowl">
              <div className="flex justify-center max-w-md mx-auto w-full pt-4">
                {sb && <MatchupRow matchup={sb} pick={playoffPicks[sb.id]} onPick={(w) => setPlayoffPick(sb.id, w)} seeding={seeding} />}
              </div>
            </RoundSection>
          </div>
          
          <div className="h-16" /> {/* Bottom padding */}
        </div>
      </ScrollArea>
    </div>
  );
}

function RoundSection({ title, children }: { title: string, children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <div className="flex-1 h-px bg-border/50" />
        <h2 className="text-xs md:text-sm font-bold uppercase tracking-widest text-muted-foreground whitespace-nowrap px-4 py-1.5 bg-secondary/30 rounded-full border border-border/50">{title}</h2>
        <div className="flex-1 h-px bg-border/50" />
      </div>
      {children}
    </div>
  );
}

function RoundMatchups({ matchups, playoffPicks, setPick, seeding }: { matchups: PlayoffMatchup[], playoffPicks: Record<string, string>, setPick: any, seeding: ConferenceSeeding[] }) {
  const afc = matchups.filter(m => m.conference === 'AFC');
  const nfc = matchups.filter(m => m.conference === 'NFC');

  return (
    <div className="flex flex-col md:flex-row gap-4 md:gap-8">
      <div className="flex-1 flex flex-col gap-3">
        {afc.map(m => <MatchupRow key={m.id} matchup={m} pick={playoffPicks[m.id]} onPick={(w) => setPick(m.id, w)} seeding={seeding} />)}
      </div>
      <div className="hidden md:block w-px bg-border/50" />
      <div className="flex-1 flex flex-col gap-3">
        {nfc.map(m => <MatchupRow key={m.id} matchup={m} matchupIndex={m.id} pick={playoffPicks[m.id]} onPick={(w) => setPick(m.id, w)} seeding={seeding} />)}
      </div>
    </div>
  );
}

function MatchupRow({ matchup, pick, onPick, seeding }: { matchup: PlayoffMatchup, pick?: string, onPick: (w: string) => void, seeding: ConferenceSeeding[], matchupIndex?: string }) {
  let homeTeamAbbr = matchup.home;
  let awayTeamAbbr = matchup.away;
  let homeSeed = matchup.homeSeed;
  let awaySeed = matchup.awaySeed;

  // Pre-fill the 1-seed slot for Divisional Round if not set yet by buildBracket
  if (matchup.round === 'DIV' && matchup.id.endsWith('DIV1') && !homeTeamAbbr) {
    const confSeeding = seeding.find(s => s.conference === matchup.conference);
    if (confSeeding) {
      homeTeamAbbr = confSeeding.seeds[0];
      homeSeed = 1;
    }
  }

  const isSB = matchup.round === 'SB';
  // Super Bowl order: AFC (home in season.ts) on left, NFC (away) on right to match columns
  const leftTeamAbbr = isSB ? homeTeamAbbr : awayTeamAbbr;
  const leftSeed = isSB ? homeSeed : awaySeed;
  const rightTeamAbbr = isSB ? awayTeamAbbr : homeTeamAbbr;
  const rightSeed = isSB ? awaySeed : homeSeed;

  const leftTeam = leftTeamAbbr ? getTeam(leftTeamAbbr) : null;
  const rightTeam = rightTeamAbbr ? getTeam(rightTeamAbbr) : null;

  return (
    <div className="flex items-stretch justify-between bg-card border border-border rounded-xl overflow-hidden h-[52px] shadow-sm transition-colors hover:border-primary/40 group">
      <TeamSide team={leftTeam} seed={leftSeed} isWinner={pick === leftTeam?.abbr} isLoser={pick && pick !== leftTeam?.abbr} isLeft onClick={() => leftTeam && onPick(leftTeam.abbr)} />
      
      <div className="flex items-center justify-center px-2 bg-secondary/20 text-[10px] font-black text-muted-foreground border-x border-border/50 shrink-0">
        {isSB ? 'VS' : '@'}
      </div>

      <TeamSide team={rightTeam} seed={rightSeed} isWinner={pick === rightTeam?.abbr} isLoser={pick && pick !== rightTeam?.abbr} isRight onClick={() => rightTeam && onPick(rightTeam.abbr)} />
    </div>
  );
}

function TeamSide({ team, seed, isWinner, isLoser, isLeft, onClick }: any) {
  if (!team) {
    return (
      <div className={cn("flex-1 flex items-center justify-center gap-2 px-3 bg-secondary/10 text-muted-foreground", isLeft ? "flex-row" : "flex-row-reverse")}>
        <div className="w-7 h-7 bg-secondary/30 rounded-md flex items-center justify-center border border-dashed border-border shrink-0 shadow-inner">
          <span className="text-xs font-bold font-mono opacity-50">?</span>
        </div>
      </div>
    );
  }

  return (
    <button 
      onClick={onClick}
      className={cn(
        "flex-1 flex items-center gap-2 px-3 transition-all relative overflow-hidden focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/50",
        isLeft ? "flex-row" : "flex-row-reverse",
        isWinner ? "bg-primary/15" : isLoser ? "opacity-40 grayscale bg-secondary/20" : "hover:bg-secondary/50"
      )}
    >
      {isWinner && <div className={cn("absolute inset-y-0 w-1 bg-primary", isLeft ? "left-0" : "right-0")} />}
      {seed && <span className="text-[10px] font-mono font-bold text-muted-foreground opacity-70 shrink-0">{seed}</span>}
      <div className="w-7 h-7 bg-white rounded-md p-1 shrink-0 flex items-center justify-center shadow-sm">
        <img src={team.logo} alt={team.abbr} className="max-w-full max-h-full object-contain" />
      </div>
      <span className={cn("text-sm font-bold whitespace-nowrap", isWinner ? "text-primary" : "text-foreground")}>{team.abbr}</span>
    </button>
  );
}
