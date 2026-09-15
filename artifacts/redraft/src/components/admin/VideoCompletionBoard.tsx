import { useMemo, useState } from "react";
import type { Draft, Team } from "@/lib/draft/models";
import { FLOCK_DRAFT } from "@/lib/historical/flockLeague";
import { computeDraftGrade, optimalLineupPoints } from "@/lib/analysis/draftGrade";
import { JYNXZI_TEAM_ID, FLOCK_FIXED_LEAGUE_ID, createFlockFixedDraft } from "@/lib/historical/fixedFlockLeague";
import { assignRosterSlots } from "@/lib/room/rosterSlots";
import { Button } from "@/components/ui/button";
import { patchSavedLeague } from "@/lib/league/leagueStore";
import { serializeDraft } from "@/lib/draft/serialization";
import { RotateCcw } from "lucide-react";
import type { League } from "@/lib/league";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ArrowLeft, Columns3 } from "lucide-react";
import { BrandHeader, BrandIdentity } from "@workspace/brand";
import { BetaBadge } from "@workspace/access";

export function VideoCompletionBoard({
  draft,
  onExit,
}: {
  draft: Draft;
  onExit: () => void;
}) {
  const [showComparison, setShowComparison] = useState(true);
  const originalGrade = useMemo(() => computeDraftGrade(FLOCK_DRAFT), []);
  const fixedGrade = useMemo(() => computeDraftGrade(draft), [draft]);
  
  const originalTeam = FLOCK_DRAFT.teams.find(t => t.id === JYNXZI_TEAM_ID)!;
  const fixedTeam = draft.teams.find(t => t.id === JYNXZI_TEAM_ID)!;
  
  const originalPoints = optimalLineupPoints(originalTeam.roster, FLOCK_DRAFT.leagueSettings);
  const fixedPoints = optimalLineupPoints(fixedTeam.roster, draft.leagueSettings);
  const ptsDelta = fixedPoints - originalPoints;
  const gradeDelta = (fixedGrade?.grade ?? 0) - (originalGrade?.grade ?? 0);

  const handleReset = () => {
    const fresh = createFlockFixedDraft();
    patchSavedLeague(FLOCK_FIXED_LEAGUE_ID, { draft: serializeDraft(fresh) });
  };

  return (
    <div className="min-h-[100dvh] bg-background p-4 sm:p-8 flex flex-col gap-8 sm:gap-10 overflow-auto selection:bg-primary/30">
      <BrandHeader
        variant="application"
        className="static shrink-0 border-0 bg-transparent"
        innerClassName="relative flex-col gap-3 px-0 text-center"
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={onExit}
          className="absolute left-0 top-0"
          data-testid="video-complete-exit"
        >
          <ArrowLeft className="mr-2 h-4 w-4" /> Video
        </Button>
        <BrandIdentity
          variant="application"
          wordmark="responsive"
          badge={<BetaBadge />}
        />
        <p className="text-xs font-bold uppercase tracking-[0.22em] text-primary">
          Flock League — Fixed
        </p>
        <h1 className="text-3xl sm:text-5xl font-display font-extrabold uppercase tracking-tight text-foreground" data-testid="video-complete-title">Jynxzi&apos;s Redraft Is Complete</h1>
        <p className="text-base sm:text-xl text-muted-foreground font-medium">Original Flock League vs. Fixed</p>
      </BrandHeader>

      <div className="grid grid-cols-1 lg:grid-cols-2 items-stretch gap-6 xl:gap-12 max-w-[1400px] mx-auto w-full">
        {/* ORIGINAL */}
        <div className="grid h-full grid-rows-[auto_auto_auto] gap-6">
          <div className="min-h-[310px] text-center bg-secondary/20 border border-border/50 rounded-2xl p-8 glass-panel relative overflow-hidden flex flex-col justify-center" data-testid="video-grade-summary-original">
            <h2 className="text-xl font-bold uppercase tracking-widest text-muted-foreground mb-4">Original Draft</h2>
            <div className="text-8xl font-black font-mono text-foreground opacity-40 leading-none">{originalGrade?.letter || "N/A"}</div>
            <div className="text-4xl font-mono mt-6 text-foreground font-bold leading-none">{originalPoints.toFixed(1)} <span className="text-xl text-muted-foreground uppercase tracking-widest">pts</span></div>
            <p className="mt-4 text-xs font-bold uppercase tracking-widest text-muted-foreground">
              Original Yahoo market baseline
            </p>
          </div>
          {originalGrade && <GradeBreakdown grade={originalGrade} />}
          <PositionGrades draft={FLOCK_DRAFT} team={originalTeam} />
        </div>

        {/* FIXED */}
        <div className="grid h-full grid-rows-[auto_auto_auto] gap-6">
          <div className="min-h-[310px] text-center bg-primary/5 border-2 border-primary/40 rounded-2xl p-8 glass-panel relative overflow-hidden shadow-[0_0_40px_rgba(var(--primary),0.1)] flex flex-col justify-center" data-testid="video-grade-summary-fixed">
            <div className="absolute inset-0 bg-gradient-to-br from-primary/10 to-transparent pointer-events-none" />
            <h2 className="text-xl font-bold uppercase tracking-widest text-primary mb-4 relative z-10 flex items-center justify-center gap-2">
              <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
              Fixed Draft
            </h2>
            <div className="text-8xl font-black font-mono text-primary drop-shadow-[0_0_15px_rgba(var(--primary),0.5)] relative z-10 leading-none">{fixedGrade?.letter || "N/A"}</div>
            <div className="text-4xl font-mono mt-6 text-foreground font-bold flex items-center justify-center gap-4 relative z-10 leading-none">
              {fixedPoints.toFixed(1)} <span className="text-xl text-muted-foreground uppercase tracking-widest">pts</span>
              <span className={`text-xl px-4 py-1.5 rounded-full font-black tracking-wider ${ptsDelta >= 0 ? "bg-primary/20 text-primary border border-primary/30" : "bg-destructive/20 text-destructive border border-destructive/30"}`} data-testid="video-points-delta">
                {ptsDelta > 0 ? "+" : ""}{ptsDelta.toFixed(1)}
              </span>
            </div>
            <p className="mt-4 text-xs font-bold uppercase tracking-widest text-muted-foreground relative z-10" data-testid="video-grade-delta">
              DraftIQu grade delta: {gradeDelta > 0 ? "+" : ""}{gradeDelta}
            </p>
          </div>
          {fixedGrade && <GradeBreakdown grade={fixedGrade} />}
          <PositionGrades draft={draft} team={fixedTeam} />
        </div>
      </div>

      {originalGrade && fixedGrade && (
        <section
          className="mx-auto grid w-full max-w-[1400px] grid-cols-1 gap-6 xl:grid-cols-2"
          data-testid="video-market-timing-audits"
        >
          <MarketTimingAuditCard title="Original Draft" grade={originalGrade} />
          <MarketTimingAuditCard title="Fixed Draft" grade={fixedGrade} highlight />
        </section>
      )}

      <div className="mx-auto flex w-full max-w-[1400px] justify-center">
        <Button
          size="lg"
          onClick={() => setShowComparison((visible) => !visible)}
          data-testid="video-toggle-comparison"
          className="h-14 px-8 font-display font-bold"
        >
          <Columns3 className="mr-2 h-5 w-5" />
          Compare Original vs Fixed
        </Button>
      </div>

      {showComparison && (
        <RosterComparison
          original={originalTeam}
          fixed={fixedTeam}
          league={draft.leagueSettings}
        />
      )}
      
      <div className="flex justify-center mt-4 pb-12">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="lg" className="h-16 px-10 text-lg font-bold uppercase tracking-widest transition-colors hover:border-primary/50 hover:text-primary" data-testid="video-retry-fixed">
              <RotateCcw className="w-5 h-5 mr-3" /> Reset Fixed Draft
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset the completed Fixed draft?</AlertDialogTitle>
              <AlertDialogDescription>
                This reopens all 15 Jynxzi selections. The original Flock League remains unchanged.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleReset} data-testid="video-confirm-complete-reset">
                Reset Draft
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

function MarketTimingAuditCard({
  title,
  grade,
  highlight = false,
}: {
  title: string;
  grade: NonNullable<ReturnType<typeof computeDraftGrade>>;
  highlight?: boolean;
}) {
  const audit = grade.marketTimingAudit;
  const formatSigned = (value: number) =>
    `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
  return (
    <article
      className={`overflow-hidden rounded-2xl border bg-card ${
        highlight ? "border-primary/50" : "border-border/60"
      }`}
      data-testid={`video-market-audit-${highlight ? "fixed" : "original"}`}
    >
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border/50 bg-secondary/20 px-5 py-4">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">
            {title}
          </p>
          <h3 className="mt-1 font-display text-xl font-extrabold text-foreground">
            Yahoo Market Timing Audit
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Actual pick − Yahoo ADP. Positive means value; N/A is neutral.
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-3xl font-black text-primary">
            {audit.score} / {audit.maxScore}
          </p>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            {audit.coveredPickCount} covered · {audit.missingPickCount} N/A
          </p>
        </div>
      </header>
      <div className="max-h-[480px] overflow-auto custom-scrollbar">
        <table className="w-full min-w-[620px] text-left text-xs">
          <thead className="sticky top-0 z-10 bg-background shadow-sm">
            <tr className="border-b border-border/50 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-2.5">Actual Pick</th>
              <th className="px-4 py-2.5">Player</th>
              <th className="px-4 py-2.5 text-right">Yahoo ADP</th>
              <th className="px-4 py-2.5 text-right">Delta</th>
              <th className="px-4 py-2.5 text-right">Contribution</th>
            </tr>
          </thead>
          <tbody>
            {audit.entries.map((entry) => (
              <tr
                key={`${entry.pick.overallPick}-${entry.pick.player.playerId}`}
                className="border-b border-border/30 last:border-0"
                data-testid={`video-market-pick-${highlight ? "fixed" : "original"}-${entry.pick.overallPick}`}
              >
                <td className="whitespace-nowrap px-4 py-2.5 font-mono font-bold text-foreground">
                  {entry.pick.round}.{String(entry.pick.pickInRound).padStart(2, "0")}{" "}
                  <span className="text-muted-foreground">#{entry.actualPick}</span>
                </td>
                <td className="px-4 py-2.5">
                  <span className="font-bold text-foreground">
                    {entry.pick.player.name}
                  </span>
                  <span className="ml-2 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                    {entry.pick.player.position}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  {entry.marketAdp === null
                    ? "N/A"
                    : entry.marketAdp.toFixed(1)}
                </td>
                <td
                  className={`px-4 py-2.5 text-right font-mono font-bold ${
                    (entry.adpDelta ?? 0) > 0
                      ? "text-success"
                      : (entry.adpDelta ?? 0) < 0
                        ? "text-destructive"
                        : "text-muted-foreground"
                  }`}
                >
                  {entry.adpDelta === null
                    ? "N/A"
                    : formatSigned(entry.adpDelta)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono font-bold text-foreground">
                  {entry.marketAdp === null
                    ? "0.00"
                    : formatSigned(entry.contribution)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

function GradeBreakdown({ grade }: { grade: NonNullable<ReturnType<typeof computeDraftGrade>> }) {
  return (
    <div className="flex flex-col gap-2">
      {grade.components.map(c => (
        <div key={c.key} className="bg-secondary/30 border border-border/50 px-5 py-4 rounded-xl flex justify-between items-center glass-panel">
          <span className="text-muted-foreground font-bold uppercase text-[10px] tracking-widest">{c.label}</span>
          <span className="text-foreground font-mono font-bold text-base">{c.score} / {c.max}</span>
        </div>
      ))}
      <div className="bg-secondary/30 border border-border/50 px-5 py-4 rounded-xl flex justify-between items-center glass-panel">
         <span className="text-muted-foreground font-bold uppercase text-[10px] tracking-widest">League Rank</span>
         <span className="text-foreground font-mono font-bold text-base">#{grade.lineupRank} of {grade.teamCount}</span>
      </div>
      <div className="bg-secondary/30 border border-border/50 px-5 py-4 rounded-xl flex justify-between items-center gap-4 glass-panel">
         <span className="min-w-0 break-words text-muted-foreground font-bold uppercase text-[10px] tracking-widest">
           {grade.marketLabel} coverage
         </span>
         <span className="shrink-0 text-foreground font-mono font-bold text-base">
           {grade.marketPickCount}/{grade.marketPickCount + grade.marketMissingPickCount}
         </span>
      </div>
    </div>
  )
}

const GRADED_POSITIONS = ["QB", "RB", "WR", "TE", "DST"] as const;

function positionPoints(team: Team, league: League, position: string): number {
  return team.roster
    .filter((player) => {
      const pos = player.position.toUpperCase();
      return position === "DST"
        ? pos === "DST" || pos === "DEF" || pos === "D/ST"
        : pos === position;
    })
    .reduce(
      (sum, player) =>
        sum +
        calculateFantasyPoints(
          player.activeProjection.stats,
          league,
          player.position,
        ),
      0,
    );
}

function rankLetter(rank: number, teamCount: number): string {
  const percentile = teamCount > 1 ? (teamCount - rank) / (teamCount - 1) : 1;
  if (percentile >= 0.82) return "A";
  if (percentile >= 0.6) return "B";
  if (percentile >= 0.36) return "C";
  if (percentile >= 0.18) return "D";
  return "F";
}

function PositionGrades({ draft, team }: { draft: Draft; team: Team }) {
  const grades = GRADED_POSITIONS.map((position) => {
    const ranked = draft.teams
      .map((candidate) => ({
        id: candidate.id,
        points: positionPoints(candidate, draft.leagueSettings, position),
      }))
      .sort((a, b) => b.points - a.points);
    const rank = ranked.findIndex((candidate) => candidate.id === team.id) + 1;
    return {
      position,
      rank,
      points: positionPoints(team, draft.leagueSettings, position),
      letter: rankLetter(rank, draft.teams.length),
    };
  });

  return (
    <div className="grid grid-cols-5 gap-2" data-testid={`video-position-grades-${team.id}`}>
      {grades.map((grade) => (
        <div key={grade.position} className="rounded-xl border border-border/50 bg-secondary/20 p-3 text-center">
          <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">{grade.position}</p>
          <p className="mt-1 font-display text-2xl font-black text-primary">{grade.letter}</p>
          <p className="text-[10px] font-mono text-muted-foreground">#{grade.rank} · {grade.points.toFixed(0)} pts</p>
        </div>
      ))}
    </div>
  );
}

function RosterComparison({
  original,
  fixed,
  league,
}: {
  original: Team;
  fixed: Team;
  league: League;
}) {
  const originalSlots = assignRosterSlots(original.roster, league);
  const fixedSlots = assignRosterSlots(fixed.roster, league);
  const count = Math.max(originalSlots.length, fixedSlots.length);
  return (
    <section className="mx-auto w-full max-w-[1400px] overflow-x-auto rounded-2xl border border-border/60 bg-card" data-testid="video-roster-comparison">
      <div className="min-w-[720px]">
      <div className="grid grid-cols-[88px_minmax(0,1fr)_minmax(0,1fr)] border-b border-border/60 bg-secondary/20 px-5 py-3 text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">
        <span>Position</span>
        <span>Original Flock League</span>
        <span>Fixed</span>
      </div>
      {Array.from({ length: count }, (_, index) => {
        const originalSlot = originalSlots[index];
        const fixedSlot = fixedSlots[index];
        return (
          <div key={index} className="grid grid-cols-[88px_minmax(0,1fr)_minmax(0,1fr)] items-center border-b border-border/30 px-5 py-3 last:border-0" data-testid={`video-comparison-row-${index}`}>
            <span className="text-xs font-black uppercase tracking-wider text-muted-foreground">
              {fixedSlot?.label ?? originalSlot?.label ?? "BN"}
            </span>
            <PlayerCell player={originalSlot?.player ?? null} />
            <PlayerCell player={fixedSlot?.player ?? null} highlight />
          </div>
        );
      })}
      </div>
    </section>
  );
}

function PlayerCell({
  player,
  highlight = false,
}: {
  player: Team["roster"][number] | null;
  highlight?: boolean;
}) {
  if (!player) return <span className="text-sm text-muted-foreground">Empty</span>;
  return (
    <span className={`min-w-0 break-words pr-3 text-sm font-bold ${highlight ? "text-primary" : "text-foreground"}`}>
      {player.name}
      <span className="ml-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {player.position} · {player.nflTeam}
      </span>
    </span>
  );
}
