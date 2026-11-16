import { useState, useMemo, useEffect, useRef } from 'react';
import { usePicks } from '@/hooks/use-picks';
import { currentWeek, gamesForWeek, getTeam, computeRecords, computeDivisionStandings, computeSeeding } from '@/lib/season';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Check, Bed } from 'lucide-react';
import { TEAMS } from '@/data/season2026';
import { TeamInfo, ScheduledGame } from '@/data/season2026';
import { motion, AnimatePresence, useDragControls } from 'framer-motion';
import type { ConferenceSeeding, TeamRecord, DivisionStanding } from '@/lib/season';
import type { FinalResult } from '@/lib/results';

export function RegularSeason() {
  // Open on the week in progress rather than Week 1.
  const [week, setWeek] = useState(() => currentWeek());
  const { picks, setPick, finalResults, resultsLoading, resultsError } = usePicks();

  // Keep the selected week's tab visible in the scrollable week strip.
  const activeWeekRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeWeekRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [week]);

  const games = useMemo(() => gamesForWeek(week), [week]);

  // Teams with no game this week are on bye; teams absent last week are "coming off bye".
  const byesThisWeek = useMemo(() => {
    const playing = new Set(games.flatMap(g => [g.home, g.away]));
    return TEAMS.filter(t => !playing.has(t.abbr)).map(t => t.abbr);
  }, [games]);

  const offByeTeams = useMemo(() => {
    if (week === 1) return new Set<string>();
    const lastWeek = new Set(gamesForWeek(week - 1).flatMap(g => [g.home, g.away]));
    return new Set(TEAMS.filter(t => !lastWeek.has(t.abbr)).map(t => t.abbr));
  }, [week]);

  const isWeekComplete = (w: number) => {
    return gamesForWeek(w).every(g => picks[g.id]);
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row overflow-hidden absolute inset-0 w-full">
      {/* Schedule Column - min-w-0/min-h-0 to prevent flex blowout; without
          min-h-0 the column grows to its content on mobile (flex-col) and the
          inner scroll area never activates. */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 border-r border-border bg-background">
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
                  ref={week === w ? activeWeekRef : undefined}
                  aria-current={week === w ? 'true' : undefined}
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
        
        <div className="px-4 py-2 text-xs text-muted-foreground" role="status" data-testid="results-status">
          {resultsError ?? (resultsLoading ? 'Checking ESPN for completed games…' : `${Object.keys(finalResults).length} final results applied from ESPN. Other games remain projections.`)}
        </div>
        <ScrollArea className="flex-1 min-h-0">
          {/* Extra bottom padding on mobile so the standings pull-up bar never covers the last game */}
          <div className="p-4 md:p-6 lg:p-8 pb-20 lg:pb-8">
            <div className="grid grid-cols-1 gap-4 max-w-xl mx-auto">
              {games.map(g => (
                <GameCard key={g.id} game={g} pick={picks[g.id]} result={finalResults[g.id]} onPick={(w) => setPick(g.id, w)} offBye={offByeTeams} />
              ))}
              {byesThisWeek.length > 0 && (
                <div className="mt-2 rounded-xl border border-border bg-secondary/20 px-4 py-3">
                  <div className="flex items-center gap-2 mb-2">
                    <Bed className="w-4 h-4 text-muted-foreground" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">On bye this week</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {byesThisWeek.map(abbr => {
                      const t = getTeam(abbr);
                      return (
                        <span key={abbr} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-semibold text-foreground">
                          <span className="w-4 h-4 bg-white rounded-sm p-px flex items-center justify-center">
                            <img src={t.logo} alt={t.abbr} className="max-w-full max-h-full object-contain" />
                          </span>
                          {t.abbr}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </ScrollArea>
      </div>

      {/* Right Landscape Column — desktop only; mobile uses the swipe-up sheet below */}
      <div className="hidden lg:flex lg:w-[440px] xl:w-[560px] 2xl:w-[640px] flex-col bg-card/30 shrink-0">
        <RightPanel picks={picks} />
      </div>

      <MobileStandingsSheet picks={picks} />
    </div>
  );
}

/** Mobile-only bottom sheet: collapsed pull-up bar; swipe up (or tap) to open
 *  the Playoff Picture / Live Standings panel, swipe down (or tap) to close. */
function MobileStandingsSheet({ picks }: { picks: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  // Drag only starts from the handle — otherwise the sheet's drag gesture
  // swallows touch scrolling inside the standings list.
  const dragControls = useDragControls();
  return (
    <div className="lg:hidden">
      {/* Collapsed pull-up bar */}
      <AnimatePresence>
        {!open && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.4, bottom: 0 }}
            onDragEnd={(_, info) => {
              if (info.offset.y < -30 || info.velocity.y < -300) setOpen(true);
            }}
            className="fixed inset-x-0 bottom-0 z-40 touch-none"
          >
            <button
              onClick={() => setOpen(true)}
              className="w-full flex flex-col items-center gap-0.5 bg-card border-t border-border pt-1.5 pb-2.5 shadow-[0_-4px_16px_rgba(0,0,0,0.35)] active:bg-secondary/50"
            >
              <div className="w-9 h-1 rounded-full bg-border" />
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
                <ChevronUp className="w-3.5 h-3.5 text-primary" />
                Swipe up · Playoff Picture &amp; Standings
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Expanded sheet */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            drag="y"
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 80 || info.velocity.y > 400) setOpen(false);
            }}
            className="fixed inset-x-0 bottom-0 z-50 h-[78dvh] flex flex-col rounded-t-2xl border-t border-border bg-card shadow-[0_-8px_32px_rgba(0,0,0,0.5)]"
          >
            <button
              onClick={() => setOpen(false)}
              onPointerDown={(e) => dragControls.start(e)}
              className="flex flex-col items-center gap-0.5 pt-1.5 pb-1 shrink-0 touch-none cursor-grab active:cursor-grabbing"
            >
              <div className="w-9 h-1 rounded-full bg-border" />
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                <ChevronDown className="w-3.5 h-3.5" />
                Swipe down to close
              </span>
            </button>
            <div className="flex-1 min-h-0 flex flex-col">
              <RightPanel picks={picks} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function GameCard({ game, pick, result, onPick, offBye }: { game: ScheduledGame, pick?: string, result?: FinalResult, onPick: (winner: string) => void, offBye: Set<string> }) {
  const home = getTeam(game.home);
  const away = getTeam(game.away);
  
  const d = new Date(game.date);
  const day = d.toLocaleDateString('en-US', { weekday: 'short' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  
  return (
    <div className="flex flex-col border border-border rounded-xl overflow-hidden bg-card transition-all hover:border-primary/50 shadow-sm">
      <div className="bg-secondary/30 px-3 py-1.5 flex justify-between items-center border-b border-border">
        <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-widest">{day} {time}</span>
        {(pick || result) && <span className="text-[10px] font-bold text-primary tracking-widest uppercase">{result ? `Final${result.homeScore === result.awayScore ? ' · Tie' : ''} · ${away.abbr} ${result.awayScore} – ${home.abbr} ${result.homeScore}` : 'Picked'}</span>}
      </div>
      <div className="flex">
        <TeamButton disabled={!!result} team={away} side="away" isWinner={pick === away.abbr} isLoser={pick === home.abbr} onClick={() => onPick(away.abbr)} offBye={offBye.has(away.abbr)} />
        <div className="flex items-center justify-center w-8 bg-secondary/20 text-[10px] font-black text-muted-foreground border-x border-border">@</div>
        <TeamButton disabled={!!result} team={home} side="home" isWinner={pick === home.abbr} isLoser={pick === away.abbr} onClick={() => onPick(home.abbr)} offBye={offBye.has(home.abbr)} />
      </div>
    </div>
  );
}

function TeamButton({ team, side, isWinner, isLoser, onClick, offBye, disabled }: { team: TeamInfo, side: 'away' | 'home', isWinner: boolean, isLoser: boolean, onClick: () => void, offBye?: boolean, disabled?: boolean }) {
  const logoBlock = (
    <div className="flex flex-col items-center gap-1 shrink-0">
      <div className="w-10 h-10 flex items-center justify-center bg-white rounded-md p-1 shadow-sm">
        <img src={team.logo} alt={team.abbr} className="max-w-full max-h-full object-contain" />
      </div>
      {offBye && (
        <span className="flex items-center gap-1 text-[9px] text-muted-foreground/80" title="Coming off bye week">
          <Bed className="w-3 h-3" />
          bye
        </span>
      )}
    </div>
  );

  return (
    <button 
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex-1 flex items-center gap-3 p-3 transition-all relative overflow-hidden group",
        isWinner ? "bg-primary/10" : isLoser ? "opacity-50 grayscale bg-secondary/20" : "hover:bg-secondary/50"
      )}
    >
      {isWinner && <div className="absolute inset-0 border-2 border-primary rounded-b-md" />}
      {side === 'away' && logoBlock}
      <div className="flex-1 flex flex-col items-center text-center overflow-hidden">
        <span className={cn("text-base font-bold leading-tight whitespace-nowrap w-full", isWinner ? "text-primary" : "text-foreground group-hover:text-primary")}>{team.abbr}</span>
        <span className="text-xs text-muted-foreground truncate w-full">{team.short}</span>
      </div>
      {side === 'home' && logoBlock}
    </button>
  );
}

function RightPanel({ picks }: { picks: Record<string, string> }) {
  const [tab, setTab] = useState<'picture' | 'standings'>('picture');
  
  const records = useMemo(() => computeRecords(picks), [picks]);
  const standings = useMemo(() => computeDivisionStandings(picks, records), [picks, records]);
  const seeding = useMemo(() => computeSeeding(picks, records), [picks, records]);

  return (
    <div className="flex flex-col h-full border-l border-border bg-card/50">
      <div className="p-4 border-b border-border bg-card/80 backdrop-blur-sm sticky top-0 z-10">
        <div className="bg-secondary/50 p-1 rounded-lg flex items-center shadow-inner">
          <button 
            onClick={() => setTab('picture')}
            className={cn(
              "flex-1 text-[11px] font-bold py-2 rounded-md transition-all uppercase tracking-wider",
              tab === 'picture' ? "bg-card text-primary shadow-sm border border-border/50" : "text-muted-foreground hover:text-foreground hover:bg-secondary/80"
            )}
          >
            Playoff Picture
          </button>
          <button 
            onClick={() => setTab('standings')}
            className={cn(
              "flex-1 text-[11px] font-bold py-2 rounded-md transition-all uppercase tracking-wider",
              tab === 'standings' ? "bg-card text-primary shadow-sm border border-border/50" : "text-muted-foreground hover:text-foreground hover:bg-secondary/80"
            )}
          >
            Live Standings
          </button>
        </div>
      </div>
      <ScrollArea className="flex-1">
        {tab === 'picture' ? (
          <PlayoffPictureView seeding={seeding} records={records} />
        ) : (
          <StandingsView standings={standings} records={records} />
        )}
      </ScrollArea>
    </div>
  );
}

function PlayoffPictureView({ seeding, records }: { seeding: ConferenceSeeding[], records: Record<string, TeamRecord> }) {
  return (
    <div className="p-4 space-y-8">
      {seeding.map(({ conference, seeds }) => {
        const isAFC = conference === 'AFC';
        return (
          <div key={conference} className="space-y-4">
            <div className="flex items-center justify-between border-b-2 pb-2" style={{ borderColor: isAFC ? 'rgba(239, 68, 68, 0.2)' : 'rgba(59, 130, 246, 0.2)' }}>
              <h3 className={cn("font-display text-xl font-black tracking-tight", isAFC ? "text-red-500" : "text-blue-500")}>
                {conference}
              </h3>
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Seeding</span>
            </div>
            
            {/* 1 Seed */}
            <div className="bg-primary/5 border border-primary/20 rounded-lg p-2 flex flex-col gap-2">
              <div className="flex items-center gap-2 px-2 text-[10px] font-bold uppercase tracking-widest text-primary">
                <span className="flex-1 h-px bg-primary/20" />
                1st Round Bye
                <span className="flex-1 h-px bg-primary/20" />
              </div>
              <TeamCard abbr={seeds[0]} seed={1} records={records} isBye />
            </div>

            {/* Wild Card Matchups */}
            <div className="space-y-3">
              <MatchupBox away={seeds[6]} awaySeed={7} home={seeds[1]} homeSeed={2} records={records} />
              <MatchupBox away={seeds[5]} awaySeed={6} home={seeds[2]} homeSeed={3} records={records} />
              <MatchupBox away={seeds[4]} awaySeed={5} home={seeds[3]} homeSeed={4} records={records} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TeamCard({ abbr, seed, records, isBye = false }: { abbr?: string, seed: number, records: Record<string, TeamRecord>, isBye?: boolean }) {
  if (!abbr) return null;
  const t = getTeam(abbr);
  const r = records[abbr];
  return (
    <div className={cn("flex items-center justify-between p-2 rounded-md transition-colors", isBye ? "bg-background/50" : "hover:bg-secondary/20")}>
      <div className="flex items-center gap-3">
        <span className={cn("text-xs font-mono font-bold w-5 text-center shrink-0", isBye ? "text-primary" : "text-muted-foreground")}>{seed}</span>
        <div className="w-8 h-8 bg-white rounded p-1 shrink-0 flex items-center justify-center shadow-sm">
          <img src={t.logo} alt={t.abbr} className="max-w-full max-h-full object-contain" />
        </div>
        <div className="flex flex-col">
          <span className="font-bold text-sm leading-none">{t.name}</span>
          <span className="text-[10px] text-muted-foreground font-mono mt-0.5">{r.wins}-{r.losses}{r.ties ? `-${r.ties}` : ''}</span>
        </div>
      </div>
    </div>
  );
}

function MatchupBox({ away, awaySeed, home, homeSeed, records }: any) {
  return (
    <div className="bg-background border border-border rounded-lg overflow-hidden flex flex-col relative shadow-sm">
      <TeamCard abbr={away} seed={awaySeed} records={records} />
      <div className="h-px bg-border ml-10" />
      <div className="absolute left-[13px] top-1/2 -translate-y-1/2 bg-background border border-border rounded text-[9px] font-black text-muted-foreground px-1 z-10 shadow-sm leading-tight">
        at
      </div>
      <TeamCard abbr={home} seed={homeSeed} records={records} />
    </div>
  );
}

function StandingsView({ standings, records }: { standings: DivisionStanding[], records: Record<string, TeamRecord> }) {
  return (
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
                <div className="divide-y divide-border flex flex-col">
                  {div.teams.map((abbr, i) => {
                    const t = getTeam(abbr);
                    const r = records[abbr];
                    return (
                      <motion.div 
                        layout 
                        key={abbr}
                        transition={{ type: "spring", stiffness: 400, damping: 30 }}
                        className="flex items-center justify-between px-3 py-2 hover:bg-secondary/20 transition-colors bg-background"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono text-muted-foreground w-3 text-right">{i + 1}</span>
                          <div className="w-6 h-6 bg-white rounded-sm p-0.5 flex items-center justify-center shrink-0">
                            <img src={t.logo} alt={t.abbr} className="max-w-full max-h-full" />
                          </div>
                          <span className="text-sm font-semibold">{t.abbr}</span>
                        </div>
                        <span className="text-sm font-mono font-medium">
                          {r.wins}-{r.losses}{r.ties ? `-${r.ties}` : ''}
                        </span>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
