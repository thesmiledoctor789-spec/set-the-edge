import { useLiveAdvisor } from "@/hooks/use-draft-api";
import { getPositionColorClass } from "@/lib/utils";
import type { LiveAdvisorNextPickOption, LiveAdvisorCompositionTarget } from "@/hooks/use-draft-api";
import { ArrowUpRight, ArrowDownRight, Minus, Target, Layers, AlertTriangle, TrendingUp, Info } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function labelStyle(label: string) {
  switch (label) {
    case "Best":    return "bg-success/15 text-success border-success/40 ring-1 ring-success/20";
    case "Good":    return "bg-primary/15 text-primary border-primary/40";
    case "Neutral": return "bg-secondary text-secondary-foreground border-border";
    case "Caution": return "bg-yellow-500/10 text-yellow-400 border-yellow-500/30";
    case "Avoid":   return "bg-destructive/10 text-destructive border-destructive/30";
    default:        return "bg-secondary text-secondary-foreground border-border";
  }
}

function sampleDot(q: string) {
  switch (q) {
    case "strong":      return "bg-success";
    case "moderate":    return "bg-yellow-400";
    case "low":         return "bg-orange-400";
    case "insufficient":return "bg-destructive";
    default:            return "bg-muted";
  }
}

function sampleLabel(q: string) {
  switch (q) {
    case "strong":      return "Strong sample";
    case "moderate":    return "Moderate sample";
    case "low":         return "Low sample";
    case "insufficient":return "Thin data";
    default:            return "";
  }
}

function buildNeededStr(c: { QB: number; RB: number; WR: number; TE: number }) {
  const parts: string[] = [];
  if (c.QB > 0) parts.push(`${c.QB}QB`);
  if (c.RB > 0) parts.push(`${c.RB}RB`);
  if (c.WR > 0) parts.push(`${c.WR}WR`);
  if (c.TE > 0) parts.push(`${c.TE}TE`);
  return parts.join(" · ") || "Build complete";
}

function posColorBg(pos: string) {
  switch (pos) {
    case "WR": return "bg-blue-500/20 text-blue-400 border-blue-500/30";
    case "RB": return "bg-green-500/20 text-green-400 border-green-500/30";
    case "QB": return "bg-red-500/20 text-red-400 border-red-500/30";
    case "TE": return "bg-orange-500/20 text-orange-400 border-orange-500/30";
    default:   return "bg-secondary text-secondary-foreground border-border";
  }
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SampleQualityBar({ quality, count }: { quality: string; count: number }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${sampleDot(quality)}`} />
      <span className="text-[10px] text-muted-foreground/70">
        {count.toLocaleString()} teams · {sampleLabel(quality)}
      </span>
    </div>
  );
}

function PickOptionCard({ opt, isBest }: { opt: LiveAdvisorNextPickOption; isBest: boolean }) {
  const isPositive = opt.deltaVsCurrent > 0.1;
  const isNegative = opt.deltaVsCurrent < -0.1;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={`relative rounded-2xl border p-4 flex flex-col gap-3 transition-colors
        ${isBest
          ? "border-success/40 bg-success/5 shadow-[0_0_20px_rgba(34,197,94,0.07)]"
          : "border-border bg-background/60 hover:border-border/80"
        }`}
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center font-display font-black text-base border ${posColorBg(opt.position)}`}>
            {opt.position}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-2xl font-display font-black text-foreground">
                {opt.advanceRate.toFixed(1)}%
              </span>
              <span className="text-xs text-muted-foreground font-medium">AR</span>
            </div>
            <div className={`flex items-center text-xs font-bold gap-0.5 ${
              isPositive ? "text-success" : isNegative ? "text-destructive" : "text-muted-foreground"
            }`}>
              {isPositive && <ArrowUpRight className="w-3 h-3" />}
              {isNegative && <ArrowDownRight className="w-3 h-3" />}
              {!isPositive && !isNegative && <Minus className="w-3 h-3" />}
              {isPositive ? "+" : ""}{opt.deltaVsCurrent.toFixed(1)}% vs your path
            </div>
          </div>
        </div>

        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border uppercase tracking-wider shrink-0 ${labelStyle(opt.label)}`}>
          {opt.label}
        </span>
      </div>

      {/* Top build for this route */}
      {opt.topBuild !== "—" && (
        <div className="flex items-center gap-2 bg-background/80 rounded-xl px-3 py-2 border border-border/60">
          <TrendingUp className="w-3.5 h-3.5 text-primary shrink-0" />
          <div className="flex flex-col min-w-0">
            <span className="text-[10px] text-muted-foreground/60 uppercase tracking-wider font-semibold">Top build path</span>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-display font-bold text-foreground">{opt.topBuild}</span>
              <span className="text-[10px] text-muted-foreground">({opt.topBuildAdvanceRate.toFixed(1)}% AR)</span>
            </div>
          </div>
        </div>
      )}

      {/* Remaining composition needed */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="w-3 h-3 text-muted-foreground/50 shrink-0" />
          <span className="text-[10px] text-muted-foreground/70 truncate">
            Still need: <span className="text-foreground/80 font-semibold">{buildNeededStr(opt.compositionNeeded)}</span>
          </span>
        </div>
        <SampleQualityBar quality={opt.sampleQuality} count={opt.sampleSize} />
      </div>
    </motion.div>
  );
}

function CompositionGuideView({ target }: { target: LiveAdvisorCompositionTarget }) {
  const positions: Array<{ pos: keyof typeof target.targetCounts; color: string }> = [
    { pos: "QB", color: "text-red-400" },
    { pos: "RB", color: "text-green-400" },
    { pos: "WR", color: "text-blue-400" },
    { pos: "TE", color: "text-orange-400" },
  ];

  return (
    <div className="glass-panel rounded-2xl p-6 flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-muted-foreground uppercase tracking-widest mb-1">Build Target</h3>
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-display font-black text-foreground">{target.build}</span>
            <span className="text-sm text-success font-semibold">{target.advanceRate.toFixed(1)}% AR</span>
          </div>
          <p className="text-xs text-muted-foreground mt-1">{target.teams.toLocaleString()} historical teams</p>
        </div>
        <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
          <Target className="w-6 h-6 text-primary" />
        </div>
      </div>

      <div className="grid grid-cols-4 gap-3">
        {positions.map(({ pos, color }) => {
          const current = target.currentCounts[pos];
          const goal    = target.targetCounts[pos];
          const needed  = target.remaining[pos];
          const done    = needed === 0;

          return (
            <div key={pos} className={`rounded-xl p-3 flex flex-col items-center gap-1 border ${
              done ? "border-success/30 bg-success/5" : "border-border bg-background/60"
            }`}>
              <span className={`text-xs font-bold uppercase tracking-wider ${color}`}>{pos}</span>
              <span className="text-2xl font-display font-black text-foreground">{current}</span>
              <span className="text-[10px] text-muted-foreground">/ {goal} target</span>
              {done
                ? <span className="text-[10px] text-success font-bold">✓ Done</span>
                : <span className="text-[10px] text-orange-400 font-semibold">+{needed} more</span>
              }
            </div>
          );
        })}
      </div>

      <div className="bg-primary/5 border border-primary/20 rounded-xl px-4 py-3">
        <div className="flex items-start gap-2">
          <Info className="w-3.5 h-3.5 text-primary mt-0.5 shrink-0" />
          <p className="text-sm text-foreground/80 leading-relaxed">{target.guidance}</p>
        </div>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function LiveAdvisorPanel() {
  const { data, isLoading, isError } = useLiveAdvisor();

  if (isLoading) {
    return (
      <div className="glass-panel rounded-2xl p-6 flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-primary border-t-transparent animate-spin" />
          <p className="text-muted-foreground animate-pulse">Scanning 1.96M historical drafts…</p>
        </div>
        <div className="space-y-3">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-28 bg-secondary/50 rounded-2xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="glass-panel rounded-2xl p-6 flex flex-col items-center justify-center gap-3 min-h-[200px]">
        <AlertTriangle className="w-8 h-8 text-destructive" />
        <p className="text-sm text-muted-foreground text-center">Advisor unavailable. Try adding a pick.</p>
      </div>
    );
  }

  const bestOption = data.nextPickOptions[0];
  const recommendedPos = bestOption?.position ?? "WR";

  return (
    <div className="flex flex-col gap-4">
      {/* ── Status bar ── */}
      <div className="glass-panel rounded-2xl px-5 py-3.5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <div>
          <span className="text-[10px] text-muted-foreground uppercase tracking-widest font-semibold block">Your path</span>
          <span className="text-lg font-display font-black text-foreground">
            {data.currentAdvanceRate.toFixed(1)}% AR
          </span>
        </div>
        <div className="w-px h-8 bg-border/60 hidden sm:block" />
        <div>
          <span className="text-[10px] text-muted-foreground uppercase tracking-widest font-semibold block">Matching teams</span>
          <span className="text-base font-bold text-foreground">{data.matchingTeams.toLocaleString()}</span>
        </div>
        <div className="w-px h-8 bg-border/60 hidden sm:block" />
        <div className="flex items-center gap-1.5">
          <div className={`w-2 h-2 rounded-full ${sampleDot(data.sampleQuality)}`} />
          <span className="text-xs text-muted-foreground font-medium capitalize">{data.sampleQuality} sample</span>
          {data.filterMode === "broadened" && (
            <span className="text-[10px] font-semibold text-yellow-400 bg-yellow-400/10 border border-yellow-400/20 px-1.5 py-0.5 rounded-md ml-1">
              broadened
            </span>
          )}
        </div>
        <div className="ml-auto hidden sm:flex items-center gap-1.5">
          <span className="text-[10px] text-muted-foreground/50 font-medium">BBM II–V · 16.7% baseline</span>
        </div>
      </div>

      {/* ── Recommended pick banner (round-specific phase) ── */}
      {data.phase === "round-specific" && bestOption && (
        <div className={`rounded-2xl p-1 bg-gradient-to-r from-${getPositionColorClass(recommendedPos, false).replace("text-", "")}/30 to-transparent`}>
          <div className="glass-panel rounded-[14px] px-5 py-3.5 flex items-center gap-4">
            <div className={`w-14 h-14 rounded-xl flex items-center justify-center font-display font-black text-xl border ${posColorBg(recommendedPos)}`}>
              {recommendedPos}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs text-muted-foreground/70 uppercase tracking-widest font-semibold mb-0.5">Recommended next pick</p>
              <p className="text-foreground font-medium leading-snug text-sm">
                {recommendedPos} advances at <span className="font-bold text-foreground">{bestOption.advanceRate.toFixed(1)}%</span>
                {bestOption.delta > 0
                  ? <span className="text-success font-semibold"> (+{bestOption.delta.toFixed(1)}% vs baseline)</span>
                  : bestOption.delta < 0
                    ? <span className="text-destructive font-semibold"> ({bestOption.delta.toFixed(1)}% vs baseline)</span>
                    : <span className="text-muted-foreground"> (at baseline)</span>
                }
                {bestOption.topBuild !== "—" && (
                  <> — targets a <span className="font-bold text-primary">{bestOption.topBuild}</span> build</>
                )}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── Round-specific: 4 pick option cards ── */}
      {data.phase === "round-specific" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <AnimatePresence mode="popLayout">
            {data.nextPickOptions.map((opt, i) => (
              <PickOptionCard
                key={opt.position}
                opt={opt}
                isBest={i === 0}
              />
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* ── Composition-guide: target build view ── */}
      {data.phase === "composition-guide" && data.compositionTarget && (
        <CompositionGuideView target={data.compositionTarget} />
      )}

      {/* Low sample warning */}
      {(data.sampleQuality === "low" || data.sampleQuality === "insufficient") && (
        <div className="flex items-start gap-2.5 bg-yellow-500/5 border border-yellow-500/20 rounded-xl px-4 py-3">
          <AlertTriangle className="w-4 h-4 text-yellow-400 mt-0.5 shrink-0" />
          <p className="text-xs text-muted-foreground leading-relaxed">
            <span className="font-semibold text-yellow-400">Small sample:</span> fewer teams match your exact draft path.
            {data.filterMode === "broadened"
              ? " Filters have been broadened to ±1–2 rounds for reliability."
              : " Consider that rates may vary with more data."}
          </p>
        </div>
      )}
    </div>
  );
}
