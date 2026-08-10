// Post-draft report card — shown in the draft room once the draft completes.
import { useMemo } from "react";
import { Award, TrendingUp, TrendingDown } from "lucide-react";
import type { Draft } from "@/lib/draft/models";
import { computeDraftGrade } from "@/lib/analysis/draftGrade";

function gradeColor(grade: number): string {
  if (grade >= 90) return "text-emerald-400";
  if (grade >= 80) return "text-primary";
  if (grade >= 70) return "text-amber-500";
  return "text-destructive";
}

export function DraftGradeCard({ draft }: { draft: Draft }) {
  const grade = useMemo(() => computeDraftGrade(draft), [draft]);
  if (!grade) return null;

  return (
    <div
      className="w-full bg-background border border-primary/30 rounded-xl p-5 glass-panel space-y-4"
      data-testid="draft-grade-card"
    >
      <div className="flex flex-wrap items-center gap-5">
        <div className="flex items-center gap-4">
          <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
            <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90">
              <circle cx="40" cy="40" r="34" fill="none" strokeWidth="6" className="stroke-border/40" />
              <circle
                cx="40"
                cy="40"
                r="34"
                fill="none"
                strokeWidth="6"
                strokeLinecap="round"
                className={`${gradeColor(grade.grade).replace("text-", "stroke-")}`}
                strokeDasharray={`${(grade.grade / 100) * 2 * Math.PI * 34} ${2 * Math.PI * 34}`}
              />
            </svg>
            <span className={`text-2xl font-display font-extrabold ${gradeColor(grade.grade)}`} data-testid="draft-grade-number">
              {grade.grade}
            </span>
          </div>
          <div>
            <p className="text-xs text-muted-foreground uppercase tracking-wider font-bold flex items-center gap-1.5">
              <Award className="h-3.5 w-3.5 text-primary" /> Draft Grade
            </p>
            <p className={`text-3xl font-display font-extrabold ${gradeColor(grade.grade)}`}>{grade.letter}</p>
            <p className="text-xs text-muted-foreground">
              Projected lineup #{grade.lineupRank} of {grade.teamCount}
            </p>
          </div>
        </div>

        <div className="flex-1 min-w-[16rem] grid gap-2">
          {grade.components.map((c) => (
            <div key={c.key} data-testid={`grade-component-${c.key}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{c.label}</span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {c.score}/{c.max}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-border/40 overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${(c.score / c.max) * 100}%` }}
                />
              </div>
              <p className="text-[11px] text-muted-foreground/70 mt-0.5">{c.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {(grade.bestPick || grade.biggestReach) && (
        <div className="flex flex-wrap gap-3 pt-1 border-t border-border/40">
          {grade.bestPick && (
            <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="grade-best-pick">
              <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
              <span>
                <span className="font-semibold text-foreground">Best value:</span>{" "}
                {grade.bestPick.pick.player.name} at pick {grade.bestPick.pick.overallPick} (
                {Math.round(grade.bestPick.adpDelta)} past ADP)
              </span>
            </p>
          )}
          {grade.biggestReach && (
            <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="grade-biggest-reach">
              <TrendingDown className="h-3.5 w-3.5 text-destructive" />
              <span>
                <span className="font-semibold text-foreground">Biggest reach:</span>{" "}
                {grade.biggestReach.pick.player.name} at pick {grade.biggestReach.pick.overallPick} (
                {Math.round(-grade.biggestReach.adpDelta)} ahead of ADP)
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
