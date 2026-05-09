import { useState, useEffect } from "react";
import { useLiveAdvisor } from "@/hooks/use-draft-api";
import { getPositionColorClass } from "@/lib/utils";
import type {
  LiveAdvisorNextPickOption,
  LiveAdvisorRecommendedBuild,
  LiveAdvisorFilterMode,
} from "@/hooks/use-draft-api";
import {
  ArrowUpRight, ArrowDownRight, Minus,
  Target, Layers, AlertTriangle, TrendingUp, CheckCircle2,
  Zap, BarChart3, Shuffle,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function labelStyle(label: string) {
  switch (label) {
    case "Best":          return "bg-success/15 text-success border-success/40 ring-1 ring-success/20";
    case "Above Average": return "bg-success/10 text-success border-success/30";
    case "Average":       return "bg-secondary text-secondary-foreground border-border";
    case "Below Average": return "bg-destructive/10 text-destructive border-destructive/30";
    default:              return "bg-secondary text-secondary-foreground border-border";
  }
}

function posColorBg(pos: string) {
  switch (pos) {
    case "WR": return "bg-blue-500/20 text-blue-400 border-blue-500/30";
    case "RB": return "bg-green-500/20 text-green-400 border-green-500/30";
    case "QB": return "bg-violet-500/20 text-violet-400 border-violet-500/30";
    case "TE": return "bg-orange-500/20 text-orange-400 border-orange-500/30";
    default:   return "bg-secondary text-secondary-foreground border-border";
  }
}

function posTextColor(pos: string) {
  switch (pos) {
    case "WR": return "text-blue-400";
    case "RB": return "text-green-400";
    case "QB": return "text-violet-400";
    case "TE": return "text-orange-400";
    default:   return "text-foreground";
  }
}

function filterModeLabel(mode: LiveAdvisorFilterMode): string | null {
  switch (mode) {
    case "smart":        return "early-round filters";
    case "first-only":   return "first-pick filters";
    case "unconstrained":return "baseline";
    default:             return null;
  }
}

function buildNeededStr(c: { QB: number; RB: number; WR: number; TE: number }) {
  const parts: string[] = [];
  if (c.QB > 0) parts.push(`${c.QB}QB`);
  if (c.RB > 0) parts.push(`${c.RB}RB`);
  if (c.WR > 0) parts.push(`${c.WR}WR`);
  if (c.TE > 0) parts.push(`${c.TE}TE`);
  return parts.join(" · ") || "Complete";
}

// ─── Pick Option Card ─────────────────────────────────────────────────────────

function PickOptionCard({ opt, isBest }: { opt: LiveAdvisorNextPickOption; isBest: boolean }) {
  const isPositive = opt.delta > 0.15;
  const isNegative = opt.delta < -0.15;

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
      {/* Header */}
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
              {isPositive  && <ArrowUpRight   className="w-3 h-3" />}
              {isNegative  && <ArrowDownRight className="w-3 h-3" />}
              {!isPositive && !isNegative && <Minus className="w-3 h-3" />}
              {isPositive ? "+" : ""}{opt.delta.toFixed(1)}% vs avg
            </div>
          </div>
        </div>

        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border uppercase tracking-wider shrink-0 ${labelStyle(opt.label)}`}>
          {opt.label}
        </span>
      </div>

      {/* Top build path */}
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

      {/* Still need */}
      <div className="flex items-center gap-1.5 min-w-0">
        <Layers className="w-3 h-3 text-muted-foreground/50 shrink-0" />
        <span className="text-[10px] text-muted-foreground/70 truncate">
          Still need: <span className="text-foreground/80 font-semibold">{buildNeededStr(opt.compositionNeeded)}</span>
        </span>
      </div>
    </motion.div>
  );
}

// ─── Top Builds Panel ────────────────────────────────────────────────────────

function TopBuildsPanel({ builds, maxBuilds }: { builds: LiveAdvisorRecommendedBuild[] | undefined; maxBuilds: number }) {
  if (!builds || builds.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl bg-secondary/40 border border-border/60 px-4 py-2.5 flex items-center gap-2.5">
        <Shuffle className="w-4 h-4 text-primary shrink-0" />
        <p className="text-xs text-muted-foreground leading-relaxed">
          Based on your first rounds — target one of these builds for the rest of your draft:
        </p>
      </div>

      <div className="flex flex-col gap-2.5">
        {builds.slice(0, maxBuilds).map((build, i) => {
          const isTop = i === 0;
          const remainingParts: string[] = [];
          if (build.remaining.QB > 0) remainingParts.push(`${build.remaining.QB} QB`);
          if (build.remaining.RB > 0) remainingParts.push(`${build.remaining.RB} RB`);
          if (build.remaining.WR > 0) remainingParts.push(`${build.remaining.WR} WR`);
          if (build.remaining.TE > 0) remainingParts.push(`${build.remaining.TE} TE`);
          const complete = remainingParts.length === 0;

          return (
            <motion.div
              key={build.build}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className={`rounded-2xl border p-4 flex flex-col gap-3
                ${isTop
                  ? "border-primary/30 bg-primary/5 shadow-[0_0_16px_rgba(255,194,26,0.06)]"
                  : "border-border/60 bg-background/60"}`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border uppercase tracking-wider shrink-0
                    ${isTop ? "bg-primary/15 text-primary border-primary/30" : "bg-secondary text-muted-foreground border-border"}`}>
                    #{i + 1}
                  </span>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl font-display font-black text-foreground">{build.build}</span>
                      <span className="text-sm font-semibold text-success">{build.advanceRate.toFixed(1)}% AR</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground/50">{build.teams.toLocaleString()} historical teams</p>
                  </div>
                </div>
                {complete && (
                  <CheckCircle2 className="w-5 h-5 text-success shrink-0" />
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <Layers className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
                {complete ? (
                  <span className="text-xs text-success font-semibold">Build complete</span>
                ) : (
                  <>
                    <span className="text-xs text-muted-foreground/60">Still need:</span>
                    {remainingParts.map(p => (
                      <span key={p} className="text-xs bg-secondary/80 text-foreground/80 px-2 py-0.5 rounded-full font-semibold border border-border/60">
                        {p}
                      </span>
                    ))}
                  </>
                )}
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Build Target Panel ───────────────────────────────────────────────────────

function BuildTargetPanel({ build }: { build: LiveAdvisorRecommendedBuild }) {
  const positions: Array<{ pos: keyof typeof build.targetCounts; color: string }> = [
    { pos: "QB", color: "text-violet-400" },
    { pos: "RB", color: "text-green-400" },
    { pos: "WR", color: "text-blue-400" },
    { pos: "TE", color: "text-orange-400" },
  ];

  return (
    <div className="glass-panel rounded-2xl p-5 flex flex-col gap-5">
      {/* Build header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-1">
            {build.isOnTrack ? "Target Build" : "Adjusted Target"}
          </h3>
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-display font-black text-foreground">{build.build}</span>
            <span className="text-sm text-success font-semibold">{build.advanceRate.toFixed(1)}% AR</span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{build.teams.toLocaleString()} historical teams</p>
        </div>
        <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border
          ${build.isOnTrack ? "bg-primary/10 border-primary/20" : "bg-yellow-500/10 border-yellow-500/20"}`}>
          {build.isOnTrack
            ? <Target className="w-6 h-6 text-primary" />
            : <AlertTriangle className="w-6 h-6 text-yellow-400" />
          }
        </div>
      </div>

      {/* Slot progress grid */}
      <div className="grid grid-cols-4 gap-2.5">
        {positions.map(({ pos, color }) => {
          const current = build.currentCounts[pos];
          const goal    = build.targetCounts[pos];
          const needed  = build.remaining[pos];
          const done    = needed === 0;
          const over    = current > goal;

          return (
            <div key={pos} className={`rounded-xl p-3 flex flex-col items-center gap-1 border
              ${over ? "border-yellow-500/40 bg-yellow-500/5"
                : done ? "border-success/30 bg-success/5"
                : "border-border bg-background/60"
              }`}
            >
              <span className={`text-xs font-bold uppercase tracking-wider ${color}`}>{pos}</span>
              <span className="text-2xl font-display font-black text-foreground">{current}</span>
              <span className="text-[10px] text-muted-foreground">/ {goal}</span>
              {over
                ? <span className="text-[10px] text-yellow-400 font-bold">+{current - goal} over</span>
                : done
                  ? <span className="text-[10px] text-success font-bold flex items-center gap-0.5"><CheckCircle2 className="w-2.5 h-2.5" /> Done</span>
                  : <span className="text-[10px] text-muted-foreground/70 font-semibold">+{needed} more</span>
              }
            </div>
          );
        })}
      </div>

      {/* Guidance */}
      <div className={`rounded-xl px-4 py-3 border
        ${build.isOnTrack ? "bg-primary/5 border-primary/20" : "bg-yellow-500/5 border-yellow-500/20"}`}>
        <p className="text-sm text-foreground/80 leading-relaxed">{build.guidance}</p>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

type Tab = "picks" | "build";

export function LiveAdvisorPanel() {
  const { data, isLoading, isError } = useLiveAdvisor();
  const [activeTab, setActiveTab] = useState<Tab>("picks");

  // Auto-switch to build tab when:
  //  • composition-guide phase (round 13+) — no next-pick options exist
  //  • isGenericFiltering — filter collapsed to unconstrained, build target is more useful
  //  • !nextPickMeaningful — all four options show the same AR (< 0.5% spread)
  useEffect(() => {
    if (
      data?.phase === "composition-guide" ||
      data?.isGenericFiltering ||
      (data?.nextPickOptions && data.nextPickOptions.length > 0 && data.nextPickMeaningful === false)
    ) {
      setActiveTab("build");
    }
  }, [data?.phase, data?.isGenericFiltering, data?.nextPickMeaningful]);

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

  const bestOption      = data.nextPickOptions[0];
  const recommendedPos  = bestOption?.position ?? "WR";
  const modeLabel       = filterModeLabel(data.filterMode);
  const isComposition   = data.phase === "composition-guide";

  // Only show the recommendation banner when there's a meaningful spread between positions.
  const optionSpread = data.nextPickOptions.length >= 2
    ? data.nextPickOptions[0].advanceRate - data.nextPickOptions[data.nextPickOptions.length - 1].advanceRate
    : 0;
  const showRecommendedBanner = !!bestOption && !data.isGenericFiltering && optionSpread >= 0.5;

  // Show 5 builds when sample from personalized conditions is good (≥5 000 teams), else 3.
  const maxBuilds = (data.buildMatchingTeams ?? 0) >= 5000 ? 5 : 3;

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
          <span className="text-[10px] text-muted-foreground uppercase tracking-widest font-semibold block">Sample</span>
          <span className="text-base font-bold text-foreground">{data.matchingTeams.toLocaleString()} teams</span>
        </div>
        {modeLabel && (
          <>
            <div className="w-px h-8 bg-border/60 hidden sm:block" />
            <span className="text-[10px] font-semibold text-muted-foreground/70 bg-secondary/60 border border-border/60 px-2 py-1 rounded-md capitalize">
              {modeLabel}
            </span>
          </>
        )}
        <div className="ml-auto hidden sm:flex items-center gap-1.5">
          <span className="text-[10px] text-muted-foreground/50 font-medium">BBM II–V · 16.7% baseline</span>
        </div>
      </div>

      {/* ── Tabs (only in round-specific phase) ── */}
      {!isComposition && (
        <div className="flex gap-1 p-1 bg-secondary/40 rounded-xl border border-border/40">
          <button
            onClick={() => setActiveTab("picks")}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors
              ${activeTab === "picks"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            <Zap className="w-3 h-3" />
            Next Pick
          </button>
          <button
            onClick={() => setActiveTab("build")}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors
              ${activeTab === "build"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            <BarChart3 className="w-3 h-3" />
            Build Target
            {data.recommendedBuild && !data.recommendedBuild.isOnTrack && (
              <span className="w-1.5 h-1.5 rounded-full bg-yellow-400 shrink-0" />
            )}
          </button>
        </div>
      )}

      <AnimatePresence mode="wait">

        {/* ── Next Pick tab ── */}
        {!isComposition && activeTab === "picks" && (
          <motion.div
            key="picks-tab"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="flex flex-col gap-3"
          >
            {/* Recommended pick banner — only when positions genuinely differ */}
            {showRecommendedBanner && (
              <div className={`rounded-2xl p-1 bg-gradient-to-r from-${getPositionColorClass(recommendedPos, false).replace("text-", "")}/25 to-transparent`}>
                <div className="glass-panel rounded-[14px] px-5 py-3.5 flex items-center gap-4">
                  <div className={`w-14 h-14 rounded-xl flex items-center justify-center font-display font-black text-xl border ${posColorBg(recommendedPos)}`}>
                    {recommendedPos}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-muted-foreground/70 uppercase tracking-widest font-semibold mb-0.5">Recommended</p>
                    <p className="text-foreground font-medium leading-snug text-sm">
                      <span className={`font-bold ${posTextColor(recommendedPos)}`}>{recommendedPos}</span>
                      {" "}→{" "}
                      <span className="font-bold text-foreground">{bestOption.advanceRate.toFixed(1)}%</span>
                      {" AR"}
                      {bestOption.delta > 0.1
                        ? <span className="text-success font-semibold"> (+{bestOption.delta.toFixed(1)}% vs avg)</span>
                        : bestOption.delta < -0.1
                          ? <span className="text-destructive font-semibold"> ({bestOption.delta.toFixed(1)}% vs avg)</span>
                          : <span className="text-muted-foreground"> (at average)</span>
                      }
                      {bestOption.topBuild !== "—" && (
                        <> → targets <span className="font-bold text-primary">{bestOption.topBuild}</span></>
                      )}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Always show 4 position cards; a small note appears when sample is thin */}
            {data.isGenericFiltering && (
              <div className="rounded-xl bg-secondary/40 border border-border/60 px-4 py-2 flex items-center gap-2">
                <Shuffle className="w-3.5 h-3.5 text-muted-foreground/60 shrink-0" />
                <p className="text-xs text-muted-foreground/70">
                  Small sample — rates are estimates. See Build Target for personalised targets.
                </p>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <AnimatePresence mode="popLayout">
                {data.nextPickOptions.map((opt, i) => (
                  <PickOptionCard key={opt.position} opt={opt} isBest={i === 0} />
                ))}
              </AnimatePresence>
            </div>
          </motion.div>
        )}

        {/* ── Build Target tab ── */}
        {(isComposition || activeTab === "build") && (
          <motion.div
            key="build-tab"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="flex flex-col gap-4"
          >
            {/*
              Round-specific phase: always show multiple personalised build targets.
              Composition-guide (round 13+) uses the slot-by-slot BuildTargetPanel instead
              since at that point the user needs specific remaining-pick guidance.
            */}
            {!isComposition && (data.topBuilds?.length ?? 0) > 0 ? (
              <TopBuildsPanel builds={data.topBuilds} maxBuilds={maxBuilds} />
            ) : data.recommendedBuild ? (
              <BuildTargetPanel build={data.recommendedBuild} />
            ) : (
              <div className="glass-panel rounded-2xl p-6 flex flex-col items-center gap-3 text-center">
                <Target className="w-8 h-8 text-muted-foreground/40" />
                <p className="text-sm text-muted-foreground">
                  Build target will appear after your first few picks.
                </p>
              </div>
            )}
          </motion.div>
        )}

      </AnimatePresence>
    </div>
  );
}
