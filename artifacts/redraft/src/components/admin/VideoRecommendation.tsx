import type { RecommendationData } from "@/components/draft/useRecommendations";
import { Button } from "@/components/ui/button";
import {
  factorLabel,
  lineupRoleLabel,
  topReasons,
} from "@/lib/room/presentation";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";

function displayAdp(adp: number): string {
  return Number.isFinite(adp) && adp < 999 ? adp.toFixed(1) : "N/A";
}

function whyText(evaluation: DecisionEvaluation): string {
  const factor = topReasons(evaluation)[0];
  const role = lineupRoleLabel(
    evaluation.inputs.lineupRole,
    evaluation.inputs.displacedPlayerName,
  );
  if (!factor) return role;
  const reason = factorLabel(factor);
  return ["QB", "TE", "K", "DST"].includes(evaluation.position)
    ? `${role}. ${reason}.`
    : reason;
}

export function VideoRecommendation({
  data,
  onTake,
}: {
  data: RecommendationData;
  onTake: (id: string) => void;
}) {
  if (data.status !== "ready" || data.evaluations.length === 0) {
    return (
      <div className="h-[360px] shrink-0 rounded-xl border border-border/50 bg-background/50 shadow-sm glass-panel flex items-center justify-center">
        <span className="animate-pulse text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          Analyzing Market...
        </span>
      </div>
    );
  }

  const topFive = data.evaluations.slice(0, 5);
  const top = topFive[0];

  return (
    <section
      className="relative flex shrink-0 flex-col overflow-hidden rounded-xl border-2 border-primary/40 bg-primary/5 shadow-xl"
      data-testid="video-recommendation"
    >
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-primary/10 to-transparent" />
      <header className="relative z-10 flex items-center justify-between border-b border-border/50 bg-background/80 px-4 py-3 backdrop-blur-md">
        <span className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-primary">
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
          Set the Edge Top 5
        </span>
        <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
          Shared Decision Engine
        </span>
      </header>
      <p className="relative z-10 border-b border-border/40 bg-background/50 px-4 py-1.5 text-[9px] font-semibold text-muted-foreground">
        Set the Edge Rank is overall across every position.
      </p>

      <div className="relative z-10 divide-y divide-border/40">
        {topFive.map((evaluation, index) => (
          <article
            key={evaluation.playerId}
            className={`px-4 py-2.5 ${
              index === 0 ? "bg-primary/10" : "bg-background/30"
            }`}
            data-testid={`video-rec-option-${index + 1}`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-black ${
                  index === 0
                    ? "border-primary/50 bg-primary text-primary-foreground"
                    : "border-border/70 bg-secondary/60 text-muted-foreground"
                }`}
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <h2
                    className="truncate font-display text-base font-extrabold tracking-tight text-foreground"
                    title={evaluation.name}
                    data-testid={
                      index === 0 ? "video-recommended-player" : undefined
                    }
                  >
                    {evaluation.name}
                  </h2>
                  <span
                    className={`shrink-0 text-[10px] font-black uppercase tracking-wider text-pos-${evaluation.position.toLowerCase()}`}
                  >
                    {evaluation.position}
                  </span>
                </div>
                <div className="mt-1 grid grid-cols-4 gap-2 text-[9px]">
                  <Metric
                    label="Overall Rank"
                    value={`#${evaluation.inputs.overallRank}`}
                  />
                  <Metric label="Yahoo ADP" value={displayAdp(evaluation.adp)} />
                  <Metric
                    label="Set the Edge Value"
                    value={evaluation.inputs.fantasyPoints.toFixed(1)}
                  />
                  <Metric
                    label="Rec Score"
                    value={evaluation.overallScore.toFixed(2)}
                  />
                </div>
                <p
                  className="mt-1.5 line-clamp-2 text-[10px] leading-snug text-muted-foreground"
                  data-testid={`video-rec-why-${index + 1}`}
                >
                  <span className="font-black uppercase tracking-wider text-foreground/70">
                    Why:
                  </span>{" "}
                  {whyText(evaluation)}
                </p>
              </div>
            </div>
          </article>
        ))}
      </div>

      <div className="relative z-10 border-t border-border/50 bg-background/70 p-3">
        <Button
          size="lg"
          onClick={() => onTake(top.playerId)}
          className="h-auto min-h-12 w-full whitespace-normal break-words rounded-lg px-3 py-3 text-center text-sm font-bold uppercase leading-tight tracking-wide shadow-[0_0_15px_rgba(var(--primary),0.2)] transition-shadow hover:shadow-[0_0_25px_rgba(var(--primary),0.4)] sm:text-base"
          data-testid="video-take-recommended"
        >
          Take Recommended Player
        </Button>
      </div>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate font-bold uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      <span className="block truncate font-mono text-xs font-bold text-foreground">
        {value}
      </span>
    </span>
  );
}