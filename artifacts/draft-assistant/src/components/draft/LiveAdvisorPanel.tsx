import { useState, useEffect } from "react";
import { useLiveAdvisor } from "@/hooks/use-draft-api";
import { useDraft } from "@/context/DraftContext";
import type { ManualConstraints } from "@/context/DraftContext";
import { getPositionColorClass } from "@/lib/utils";
import type {
  LiveAdvisorNextPickOption,
  LiveAdvisorRecommendedBuild,
  LiveAdvisorLockedExclusion,
} from "@/hooks/use-draft-api";
import {
  ArrowUpRight, ArrowDownRight, Minus,
  Target, Layers, AlertTriangle, TrendingUp, CheckCircle2,
  Zap, BarChart3, Shuffle, Sparkles, RefreshCw, Sliders, Lock,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
type Pos = (typeof POSITIONS)[number];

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
    case "WR": return "bg-orange-500/20 text-orange-400 border-orange-500/30";
    case "RB": return "bg-green-500/20 text-green-400 border-green-500/30";
    case "QB": return "bg-violet-500/20 text-violet-400 border-violet-500/30";
    case "TE": return "bg-blue-500/20 text-blue-400 border-blue-500/30";
    default:   return "bg-secondary text-secondary-foreground border-border";
  }
}

function posTextColor(pos: string) {
  switch (pos) {
    case "WR": return "text-orange-400";
    case "RB": return "text-green-400";
    case "QB": return "text-violet-400";
    case "TE": return "text-blue-400";
    default:   return "text-foreground";
  }
}

function buildNeededStr(c: { QB: number; RB: number; WR: number; TE: number }) {
  const parts: string[] = [];
  if (c.QB > 0) parts.push(`${c.QB} QB`);
  if (c.RB > 0) parts.push(`${c.RB} RB`);
  if (c.WR > 0) parts.push(`${c.WR} WR`);
  if (c.TE > 0) parts.push(`${c.TE} TE`);
  return parts.join(", ") || "Complete";
}

// ─── Confidence Badge ─────────────────────────────────────────────────────────

function confidenceMeta(confidence: "low" | "medium" | "high") {
  switch (confidence) {
    case "low":
      return { label: "Thin history",    cls: "bg-yellow-500/10 text-yellow-400 border-yellow-500/30", Icon: AlertTriangle };
    case "medium":
      return { label: "Limited history", cls: "bg-secondary text-muted-foreground border-border",        Icon: AlertTriangle };
    default:
      return { label: "Well sampled",    cls: "bg-success/10 text-success border-success/25",            Icon: CheckCircle2 };
  }
}

function ConfidenceBadge({ confidence, sampleSize }: { confidence: "low" | "medium" | "high"; sampleSize: number }) {
  const meta = confidenceMeta(confidence);
  const Icon = meta.Icon;
  return (
    <span
      title={`${sampleSize.toLocaleString()} comparable historical teams back this rate`}
      data-testid={`confidence-${confidence}`}
      className={`flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md border shrink-0 ${meta.cls}`}
    >
      <Icon className="w-2.5 h-2.5" />
      {meta.label}
    </span>
  );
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
              <span className="text-xs text-muted-foreground font-medium">to playoffs</span>
            </div>
            <div className={`flex items-center text-xs font-bold gap-0.5 ${
              isPositive ? "text-success" : isNegative ? "text-destructive" : "text-muted-foreground"
            }`}>
              {isPositive  && <ArrowUpRight   className="w-3 h-3" />}
              {isNegative  && <ArrowDownRight className="w-3 h-3" />}
              {!isPositive && !isNegative && <Minus className="w-3 h-3" />}
              {isPositive ? "+" : ""}{opt.delta.toFixed(1)}% vs average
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
            <span className="text-[10px] text-muted-foreground/60 uppercase tracking-wider font-semibold">Leads to a</span>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-display font-bold text-foreground">{opt.topBuild} build</span>
              <span className="text-[10px] text-muted-foreground">({opt.topBuildAdvanceRate.toFixed(1)}% playoffs)</span>
            </div>
          </div>
        </div>
      )}

      {/* Still need + confidence */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="w-3 h-3 text-muted-foreground/50 shrink-0" />
          <span className="text-[10px] text-muted-foreground/70 truncate">
            Still need: <span className="text-foreground/80 font-semibold">{buildNeededStr(opt.compositionNeeded)}</span>
          </span>
        </div>
        <ConfidenceBadge confidence={opt.confidence} sampleSize={opt.sampleSize} />
      </div>

      {/* Reason */}
      {opt.reason && (
        <p
          className="text-[11px] text-muted-foreground/80 leading-snug border-t border-border/40 pt-2"
          data-testid={`reason-${opt.position}`}
        >
          {opt.reason}
        </p>
      )}
    </motion.div>
  );
}

// ─── Locked Exclusion Ghost Row ───────────────────────────────────────────────

function LockedExclusionRow({
  exclusion,
  onUnlock,
}: {
  exclusion: LiveAdvisorLockedExclusion;
  onUnlock: () => void;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      data-testid={`locked-exclusion-${exclusion.position}`}
      className="flex items-center gap-3 rounded-xl border border-dashed border-border/50 bg-background/30 px-3 py-2 opacity-70"
    >
      <div
        className={`w-8 h-8 rounded-lg flex items-center justify-center font-display font-black text-xs border ${posColorBg(exclusion.position)} opacity-80`}
      >
        {exclusion.position}
      </div>
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <Lock className="w-3 h-3 text-muted-foreground/60 shrink-0" />
        <p className="text-[11px] text-muted-foreground/80 leading-snug truncate">
          <span className={`font-bold ${posTextColor(exclusion.position)}`}>{exclusion.position}</span>
          {": "}
          {exclusion.reason}
        </p>
      </div>
      <button
        onClick={onUnlock}
        data-testid={`btn-unlock-exclusion-${exclusion.position}`}
        className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-md border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 transition-colors shrink-0"
      >
        <Lock className="w-3 h-3" />
        Unlock
      </button>
    </motion.div>
  );
}

// ─── Top Builds Panel ────────────────────────────────────────────────────────

function TopBuildsPanel({
  builds,
  maxBuilds,
  targetBuild,
  onLock,
  onUnlock,
}: {
  builds: LiveAdvisorRecommendedBuild[] | undefined;
  maxBuilds: number;
  targetBuild: string | null;
  onLock: (build: string) => void;
  onUnlock: () => void;
}) {
  if (!builds || builds.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl bg-secondary/40 border border-border/60 px-4 py-2.5 flex items-center gap-2.5">
        <Shuffle className="w-4 h-4 text-primary shrink-0" />
        <p className="text-xs text-muted-foreground leading-relaxed">
          Based on your picks so far, here are the best roster builds to aim for:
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
                      <span className="text-sm font-semibold text-success">{build.advanceRate.toFixed(1)}% playoffs</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground/50">{build.teams.toLocaleString()} past teams used this build</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {complete && (
                    <CheckCircle2 className="w-5 h-5 text-success" />
                  )}
                  {targetBuild === build.build ? (
                    <button
                      onClick={onUnlock}
                      data-testid={`btn-unlock-build-${build.build}`}
                      className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-md border border-primary/40 bg-primary/15 text-primary hover:bg-primary/25 transition-colors"
                    >
                      <Lock className="w-3 h-3" />
                      Locked
                    </button>
                  ) : (
                    <button
                      onClick={() => onLock(build.build)}
                      data-testid={`btn-lock-build-${build.build}`}
                      className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-md border border-border/60 bg-background/60 text-muted-foreground hover:text-foreground hover:border-border transition-colors"
                    >
                      <Lock className="w-3 h-3" />
                      Lock
                    </button>
                  )}
                </div>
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

function BuildTargetPanel({ build, autoLocked }: { build: LiveAdvisorRecommendedBuild; autoLocked?: boolean }) {
  const positions: Array<{ pos: keyof typeof build.targetCounts; color: string }> = [
    { pos: "QB", color: "text-violet-400" },
    { pos: "RB", color: "text-green-400" },
    { pos: "WR", color: "text-orange-400" },
    { pos: "TE", color: "text-blue-400" },
  ];

  return (
    <div className="glass-panel rounded-2xl p-5 flex flex-col gap-5">
      {/* Auto-lock banner */}
      {autoLocked && (
        <div
          className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5 flex items-center gap-2"
          data-testid="banner-auto-locked"
        >
          <Lock className="w-4 h-4 text-primary shrink-0" />
          <p className="text-[11px] text-foreground/80 leading-snug">
            <span className="font-bold text-primary">Locked in.</span> Only one viable build remains from here. Your target is set automatically.
          </p>
        </div>
      )}

      {/* Build header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-1">
            {build.isOnTrack ? "Your Target Build" : "Adjusted Target"}
          </h3>
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-display font-black text-foreground">{build.build}</span>
            <span className="text-sm text-success font-semibold">{build.advanceRate.toFixed(1)}% playoffs</span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{build.teams.toLocaleString()} historical teams used this</p>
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
                  : <span className="text-[10px] text-muted-foreground/70 font-semibold">need {needed} more</span>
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

// ─── Manual Constraints Panel ────────────────────────────────────────────────

function PlanToggle({
  label, value, options, onChange, testid,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (v: string) => void;
  testid: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70 shrink-0 w-16">{label}</span>
      <div className="flex flex-wrap gap-1 p-1 bg-secondary/40 rounded-lg border border-border/40 flex-1">
        {options.map(opt => (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            data-testid={`btn-${testid}-${opt.value}`}
            className={`text-[10px] font-semibold px-2 py-1 rounded-md transition-colors
              ${value === opt.value
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function RangeStepper({
  label, value, onChange, testid,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  testid: string;
}) {
  const display = value ?? " ";
  const dec = () => {
    if (value === undefined) return;
    const next = value - 1;
    if (next < 1) onChange(undefined);
    else onChange(next);
  };
  const inc = () => {
    if (value === undefined) onChange(6);
    else if (value < 18) onChange(value + 1);
  };
  return (
    <div className="flex flex-col items-start gap-1 rounded-xl border border-border bg-background/60 px-3 py-2">
      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">{label}</span>
      <div className="flex items-center gap-1.5">
        <button onClick={dec} className="w-6 h-6 rounded-md border border-border hover:bg-secondary text-sm font-bold" data-testid={`btn-${testid}-dec`}>−</button>
        <span className="text-lg font-display font-black text-foreground w-6 text-center tabular-nums" data-testid={`val-${testid}`}>{display}</span>
        <button onClick={inc} className="w-6 h-6 rounded-md border border-border hover:bg-secondary text-sm font-bold" data-testid={`btn-${testid}-inc`}>+</button>
      </div>
    </div>
  );
}

function PosStepper({
  pos, label, value, min, max, onChange,
}: { pos: Pos; label: string; value: number | undefined; min: number; max: number; onChange: (v: number | undefined) => void }) {
  const display = value ?? " ";
  const dec = () => {
    if (value === undefined) return;
    const next = value - 1;
    if (next < min) onChange(undefined);
    else onChange(next);
  };
  const inc = () => {
    if (value === undefined) onChange(min);
    else if (value < max) onChange(value + 1);
  };
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl border border-border bg-background/60 px-2 py-2">
      <span className={`text-[10px] font-bold uppercase tracking-wider ${posTextColor(pos)}`}>{pos}</span>
      <span className="text-[9px] text-muted-foreground/60 uppercase">{label}</span>
      <div className="flex items-center gap-1.5">
        <button onClick={dec} className="w-6 h-6 rounded-md border border-border hover:bg-secondary text-sm font-bold" data-testid={`btn-${label.toLowerCase()}-${pos}-dec`}>−</button>
        <span className="text-lg font-display font-black text-foreground w-6 text-center tabular-nums">{display}</span>
        <button onClick={inc} className="w-6 h-6 rounded-md border border-border hover:bg-secondary text-sm font-bold" data-testid={`btn-${label.toLowerCase()}-${pos}-inc`}>+</button>
      </div>
    </div>
  );
}

function ManualConstraintsPanel({
  constraints, onChange, warning,
}: { constraints: ManualConstraints | null; onChange: (c: ManualConstraints | null) => void; warning: string | null }) {
  const floors = constraints?.positionFloors ?? {};
  const ceilings = constraints?.positionCeilings ?? {};
  const qbPlan: NonNullable<ManualConstraints["qbPlan"]> = constraints?.qbPlan ?? "open";
  const rbPlan: NonNullable<ManualConstraints["rbPlan"]> = constraints?.rbPlan ?? "open";
  const wrPlan: NonNullable<ManualConstraints["wrPlan"]> = constraints?.wrPlan ?? "open";
  const tePlan: NonNullable<ManualConstraints["tePlan"]> = constraints?.tePlan ?? "open";
  const qb2By = constraints?.qb2ByRound;
  const te1By = constraints?.te1ByRound;

  const composeOut = (overrides: {
    positionFloors?:   Record<string, number>;
    positionCeilings?: Record<string, number>;
    qbPlan?: NonNullable<ManualConstraints["qbPlan"]>;
    rbPlan?: NonNullable<ManualConstraints["rbPlan"]>;
    wrPlan?: NonNullable<ManualConstraints["wrPlan"]>;
    tePlan?: NonNullable<ManualConstraints["tePlan"]>;
    qb2ByRound?: number | undefined;
    te1ByRound?: number | undefined;
    _clearQb2?: boolean;
    _clearTe1?: boolean;
  }): ManualConstraints | null => {
    const nextFloors   = overrides.positionFloors   ?? floors;
    const nextCeilings = overrides.positionCeilings ?? ceilings;
    const nextQbPlan   = overrides.qbPlan ?? qbPlan;
    const nextRbPlan   = overrides.rbPlan ?? rbPlan;
    const nextWrPlan   = overrides.wrPlan ?? wrPlan;
    const nextTePlan   = overrides.tePlan ?? tePlan;
    const nextQb2By    = overrides._clearQb2 ? undefined : (overrides.qb2ByRound ?? qb2By);
    const nextTe1By    = overrides._clearTe1 ? undefined : (overrides.te1ByRound ?? te1By);
    const out: ManualConstraints = {
      ...(Object.keys(nextFloors).length   ? { positionFloors:   nextFloors   } : {}),
      ...(Object.keys(nextCeilings).length ? { positionCeilings: nextCeilings } : {}),
      ...(nextQbPlan !== "open" ? { qbPlan: nextQbPlan } : {}),
      ...(nextRbPlan !== "open" ? { rbPlan: nextRbPlan } : {}),
      ...(nextWrPlan !== "open" ? { wrPlan: nextWrPlan } : {}),
      ...(nextTePlan !== "open" ? { tePlan: nextTePlan } : {}),
      ...(typeof nextQb2By === "number" ? { qb2ByRound: nextQb2By } : {}),
      ...(typeof nextTe1By === "number" ? { te1ByRound: nextTe1By } : {}),
    };
    return Object.keys(out).length ? out : null;
  };

  const setFloor = (p: Pos, v: number | undefined) => {
    const next = { ...floors };
    if (v === undefined) delete next[p]; else next[p] = v;
    onChange(composeOut({ positionFloors: next }));
  };
  const setCeil = (p: Pos, v: number | undefined) => {
    const next = { ...ceilings };
    if (v === undefined) delete next[p]; else next[p] = v;
    onChange(composeOut({ positionCeilings: next }));
  };
  const setQbPlan = (v: NonNullable<ManualConstraints["qbPlan"]>) => onChange(composeOut({ qbPlan: v }));
  const setRbPlan = (v: NonNullable<ManualConstraints["rbPlan"]>) => onChange(composeOut({ rbPlan: v }));
  const setWrPlan = (v: NonNullable<ManualConstraints["wrPlan"]>) => onChange(composeOut({ wrPlan: v }));
  const setTePlan = (v: NonNullable<ManualConstraints["tePlan"]>) => onChange(composeOut({ tePlan: v }));
  const setQb2By  = (v: number | undefined) => onChange(composeOut(v === undefined ? { _clearQb2: true } : { qb2ByRound: v }));
  const setTe1By  = (v: number | undefined) => onChange(composeOut(v === undefined ? { _clearTe1: true } : { te1ByRound: v }));

  const clear = () => onChange(null);

  return (
    <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3" data-testid="manual-constraints-panel">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-primary" />
          <h3 className="text-xs font-bold uppercase tracking-widest text-foreground">Position constraints</h3>
        </div>
        {(Object.keys(floors).length > 0 || Object.keys(ceilings).length > 0) && (
          <button onClick={clear} className="text-[10px] text-muted-foreground hover:text-foreground uppercase tracking-wider font-semibold" data-testid="btn-clear-constraints">
            Clear all
          </button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground/70 leading-relaxed">
        Pick a plan, set range deadlines, and floor/ceiling counts. Engine only considers builds matching your rules.
      </p>

      {/* Plan toggles — combos compose across positions (e.g. Hero RB + Elite TE + Late QB). */}
      <div className="flex flex-col gap-2">
        <PlanToggle
          label="QB plan"
          value={qbPlan}
          options={[
            { value: "open",     label: "Open"     },
            { value: "1QB",      label: "1 QB"     },
            { value: "2QB",      label: "2 QB"     },
            { value: "early",    label: "Early"    },
            { value: "balanced", label: "Balanced" },
            { value: "late",     label: "Late"     },
            { value: "punt",     label: "Punt"     },
          ]}
          onChange={setQbPlan as (v: string) => void}
          testid="qb-plan"
        />
        <PlanToggle
          label="RB plan"
          value={rbPlan}
          options={[
            { value: "open",     label: "Open"     },
            { value: "hero",     label: "Hero"     },
            { value: "balanced", label: "Balanced" },
            { value: "zero",     label: "Zero"     },
            { value: "anchor",   label: "Anchor"   },
          ]}
          onChange={setRbPlan as (v: string) => void}
          testid="rb-plan"
        />
        <PlanToggle
          label="WR plan"
          value={wrPlan}
          options={[
            { value: "open",     label: "Open"     },
            { value: "robust",   label: "Robust"   },
            { value: "balanced", label: "Balanced" },
            { value: "heavy",    label: "Heavy"    },
          ]}
          onChange={setWrPlan as (v: string) => void}
          testid="wr-plan"
        />
        <PlanToggle
          label="TE plan"
          value={tePlan}
          options={[
            { value: "open",     label: "Open"     },
            { value: "elite",    label: "Elite"    },
            { value: "balanced", label: "Balanced" },
            { value: "late",     label: "Late"     },
            { value: "punt",     label: "Punt"     },
          ]}
          onChange={setTePlan as (v: string) => void}
          testid="te-plan"
        />
      </div>

      {/* Range constraints */}
      <div className="grid grid-cols-2 gap-2">
        <RangeStepper
          label="2nd QB by R≤"
          value={qb2By}
          onChange={setQb2By}
          testid="qb2-by-round"
        />
        <RangeStepper
          label="TE1 by R≤"
          value={te1By}
          onChange={setTe1By}
          testid="te1-by-round"
        />
      </div>

      <div className="grid grid-cols-4 gap-2">
        {POSITIONS.map(p => (
          <PosStepper key={`min-${p}`} pos={p} label="Min" value={floors[p]} min={0} max={18} onChange={(v) => setFloor(p, v)} />
        ))}
      </div>
      <div className="grid grid-cols-4 gap-2">
        {POSITIONS.map(p => (
          <PosStepper key={`max-${p}`} pos={p} label="Max" value={ceilings[p]} min={0} max={18} onChange={(v) => setCeil(p, v)} />
        ))}
      </div>
      {warning && (
        <div className="rounded-xl bg-yellow-500/10 border border-yellow-500/30 px-3 py-2 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-yellow-400 shrink-0 mt-0.5" />
          <p className="text-[11px] text-yellow-200/90 leading-snug">{warning}</p>
        </div>
      )}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

type Tab = "picks" | "build";

export function LiveAdvisorPanel() {
  const { advisorMode, setAdvisorMode, targetBuild, setTargetBuild, manualConstraints, setManualConstraints } = useDraft();
  const { data, isLoading, isError } = useLiveAdvisor();
  const [activeTab, setActiveTab] = useState<Tab>("picks");
  const [showLottery, setShowLottery] = useState(false);
  // Builds are unlocked by default. The user must explicitly click "Lock"
  // on a top-build card to commit to a target. The server's `committedTarget`
  // is shown as a suggestion only and never auto-applied.
  const handleLockBuild = (build: string) => setTargetBuild(build);
  const handleUnlockTarget = () => setTargetBuild(null);

  // Reset lottery reveal when picks/mode change
  useEffect(() => { setShowLottery(false); }, [data?.matchingTeams, advisorMode]);

  useEffect(() => {
    if (!data) return;
    if (data.phase === "composition-guide" || data.isGenericFiltering) {
      setActiveTab("build");
      return;
    }
    // Also redirect when all options carry the same rate — no per-position signal to show
    if (data.nextPickOptions.length >= 2) {
      const spread = data.nextPickOptions[0].advanceRate - data.nextPickOptions[data.nextPickOptions.length - 1].advanceRate;
      if (spread < 0.1) setActiveTab("build");
    }
  }, [data?.phase, data?.isGenericFiltering, data?.nextPickOptions]);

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
  const isComposition   = data.phase === "composition-guide";

  const optionSpread = data.nextPickOptions.length >= 2
    ? data.nextPickOptions[0].advanceRate - data.nextPickOptions[data.nextPickOptions.length - 1].advanceRate
    : 0;
  const showRecommendedBanner = !!bestOption && !data.isGenericFiltering && optionSpread >= 0.5;

  const maxBuilds = (data.buildMatchingTeams ?? 0) >= 5000 ? 5 : 3;

  const top3 = data.topBuilds?.slice(0, 3) ?? [];
  const lottery = data.lotteryBuild;

  return (
    <div className="flex flex-col gap-4">

      {/* ── Mode toggle ── */}
      <div className="flex items-center gap-2">
        <div className="flex gap-1 p-1 bg-secondary/40 rounded-xl border border-border/40">
          <button
            onClick={() => setAdvisorMode("auto")}
            data-testid="btn-mode-auto"
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-[11px] font-semibold transition-colors
              ${advisorMode === "auto"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            <Sparkles className="w-3 h-3" />
            Auto
          </button>
          <button
            onClick={() => setAdvisorMode("manual")}
            data-testid="btn-mode-manual"
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-[11px] font-semibold transition-colors
              ${advisorMode === "manual"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            <Sliders className="w-3 h-3" />
            Manual
          </button>
        </div>
        {targetBuild && data.committedTarget === targetBuild && !data.retargeted && (
          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground/70 ml-auto">
            <Lock className="w-3 h-3" />
            Target locked: <span className="font-bold text-foreground">{targetBuild}</span>
            <button
              onClick={handleUnlockTarget}
              className="ml-1 text-primary hover:text-primary/80 underline underline-offset-2"
              data-testid="btn-unlock-target"
            >
              unlock
            </button>
          </div>
        )}
        {data.autoLocked && !targetBuild && !data.retargeted && data.committedTarget && (
          <div
            className="flex items-center gap-1.5 text-[10px] text-muted-foreground/70 ml-auto"
            data-testid="indicator-auto-locked"
          >
            <Lock className="w-3 h-3 text-primary" />
            Auto-locked: <span className="font-bold text-foreground">{data.committedTarget}</span>
          </div>
        )}
      </div>

      {/* ── Re-target banner ── */}
      {data.retargeted && data.committedTarget && (
        <div className="rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 flex items-start gap-3" data-testid="banner-retargeted">
          <RefreshCw className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-yellow-100/90 font-semibold mb-0.5">Re-targeted to {data.committedTarget}</p>
            <p className="text-[11px] text-yellow-200/70 leading-snug">
              Your prior target is no longer reachable. New target locked in.
            </p>
          </div>
          <button
            onClick={() => setTargetBuild(data.committedTarget)}
            className="text-[10px] font-bold uppercase tracking-wider text-yellow-200 hover:text-yellow-100 border border-yellow-500/40 hover:border-yellow-500/60 rounded-md px-2 py-1 shrink-0"
            data-testid="btn-accept-retarget"
          >
            OK
          </button>
        </div>
      )}

      {/* ── Manual constraints panel ── */}
      {advisorMode === "manual" && (
        <ManualConstraintsPanel
          constraints={manualConstraints}
          onChange={setManualConstraints}
          warning={data.manualWarning}
        />
      )}

      {/* ── Sample too small banner ── */}
      {data.sampleTooSmall && (
        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3 border border-yellow-500/30" data-testid="banner-sample-small">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs text-yellow-100/90 font-semibold mb-0.5">Small sample size</p>
              <p className="text-[11px] text-muted-foreground/80 leading-snug">
                Only {data.buildMatchingTeams.toLocaleString()} historical teams hit a comparable build. Per-position picks are noisy, so focus on which build to aim for instead.
              </p>
            </div>
          </div>
          {top3.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[10px] uppercase tracking-widest text-muted-foreground/60 font-semibold">Top 3 builds in your cohort</span>
              {top3.map((b, i) => (
                <div key={b.build} className="flex items-center justify-between rounded-lg border border-border/60 bg-background/60 px-3 py-1.5">
                  <span className="text-xs font-display font-bold text-foreground">#{i + 1} {b.build}</span>
                  <span className="text-xs text-success font-semibold">{b.advanceRate.toFixed(1)}%</span>
                </div>
              ))}
            </div>
          )}
          {lottery && (
            data.autoLocked ? (
              <div
                className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5 flex items-start gap-2"
                data-testid="note-lottery-followed"
              >
                <Sparkles className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <p className="text-[11px] text-foreground/80 leading-snug">
                  You're following a <span className="font-bold text-primary">lottery ticket</span>: only one build
                  (<span className="font-semibold text-foreground">{lottery.build}</span>, {lottery.advanceRate.toFixed(1)}%)
                  remains from a thin sample. It's a high-variance path, not a safe favorite.
                </p>
              </div>
            ) : showLottery ? (
              <div className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5 flex items-center justify-between" data-testid="card-lottery-build">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary" />
                  <div>
                    <p className="text-[10px] text-primary uppercase tracking-widest font-bold">Lottery ticket</p>
                    <p className="text-sm font-display font-black text-foreground">{lottery.build}</p>
                  </div>
                </div>
                <span className="text-sm text-success font-bold">{lottery.advanceRate.toFixed(1)}%</span>
              </div>
            ) : (
              <button
                onClick={() => setShowLottery(true)}
                className="text-[11px] font-bold uppercase tracking-wider text-primary hover:text-primary/80 border border-primary/30 hover:border-primary/60 rounded-lg py-1.5"
                data-testid="btn-reveal-lottery"
              >
                Reveal lottery ticket build →
              </button>
            )
          )}
        </div>
      )}

      {/* ── Status bar ── */}
      <div className="glass-panel rounded-2xl px-5 py-3.5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <div>
          <span className="text-[10px] text-muted-foreground uppercase tracking-widest font-semibold block">Your playoff odds</span>
          <span className="text-lg font-display font-black text-foreground">
            {data.currentAdvanceRate.toFixed(1)}%
          </span>
        </div>
        <div className="w-px h-8 bg-border/60 hidden sm:block" />
        <div>
          <span className="text-[10px] text-muted-foreground uppercase tracking-widest font-semibold block">Similar teams</span>
          <span className="text-base font-bold text-foreground">{data.matchingTeams.toLocaleString()}</span>
        </div>
        <div className="ml-auto hidden sm:flex items-center gap-1.5">
          <span className="text-[10px] text-muted-foreground/50 font-medium">avg: 16.7%</span>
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
            What to Pick
          </button>
          <button
            onClick={() => setActiveTab("build")}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors
              ${activeTab === "build"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            <BarChart3 className="w-3 h-3" />
            Roster Target
            {data.recommendedBuild && !data.recommendedBuild.isOnTrack && (
              <span className="w-1.5 h-1.5 rounded-full bg-yellow-400 shrink-0" />
            )}
          </button>
        </div>
      )}

      <AnimatePresence mode="wait">

        {/* ── What to Pick tab ── */}
        {!isComposition && activeTab === "picks" && (
          <motion.div
            key="picks-tab"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="flex flex-col gap-3"
          >
            {/* Recommended pick banner */}
            {showRecommendedBanner && (
              <div className={`rounded-2xl p-1 bg-gradient-to-r from-${getPositionColorClass(recommendedPos, false).replace("text-", "")}/25 to-transparent`}>
                <div className="glass-panel rounded-[14px] px-5 py-3.5 flex items-center gap-4">
                  <div className={`w-14 h-14 rounded-xl flex items-center justify-center font-display font-black text-xl border ${posColorBg(recommendedPos)}`}>
                    {recommendedPos}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-muted-foreground/70 uppercase tracking-widest font-semibold mb-0.5">Best pick here</p>
                    <p className="text-foreground font-medium leading-snug text-sm">
                      <span className={`font-bold ${posTextColor(recommendedPos)}`}>{recommendedPos}</span>
                      {" → "}
                      <span className="font-bold text-foreground">{bestOption.advanceRate.toFixed(1)}%</span>
                      {" playoff odds"}
                      {bestOption.delta > 0.1
                        ? <span className="text-success font-semibold"> (+{bestOption.delta.toFixed(1)}% vs average)</span>
                        : bestOption.delta < -0.1
                          ? <span className="text-destructive font-semibold"> ({bestOption.delta.toFixed(1)}% vs average)</span>
                          : <span className="text-muted-foreground"> (at average)</span>
                      }
                      {bestOption.topBuild !== "—" && (
                        <> → leads to <span className="font-bold text-primary">{bestOption.topBuild}</span></>
                      )}
                    </p>
                  </div>
                  {bestOption.topBuild !== "—" && (
                    targetBuild === bestOption.topBuild ? (
                      <button
                        onClick={handleUnlockTarget}
                        data-testid="btn-unlock-build-banner"
                        className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1.5 rounded-md border border-primary/40 bg-primary/15 text-primary hover:bg-primary/25 transition-colors shrink-0"
                      >
                        <Lock className="w-3 h-3" />
                        Locked
                      </button>
                    ) : (
                      <button
                        onClick={() => handleLockBuild(bestOption.topBuild)}
                        data-testid="btn-lock-build-banner"
                        className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1.5 rounded-md border border-border/60 bg-background/60 text-muted-foreground hover:text-foreground hover:border-border transition-colors shrink-0"
                      >
                        <Lock className="w-3 h-3" />
                        Lock build
                      </button>
                    )
                  )}
                </div>
              </div>
            )}

            {data.isGenericFiltering && (
              <div className="rounded-xl bg-secondary/40 border border-border/60 px-4 py-2 flex items-center gap-2">
                <Shuffle className="w-3.5 h-3.5 text-muted-foreground/60 shrink-0" />
                <p className="text-xs text-muted-foreground/70">
                  Smaller sample. See Roster Target for your personalized build goal.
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

            {targetBuild && data.lockedExclusions && data.lockedExclusions.length > 0 && (
              <div
                className="flex flex-col gap-1.5 mt-1"
                data-testid="locked-exclusions-list"
              >
                <AnimatePresence>
                  {data.lockedExclusions.map(ex => (
                    <LockedExclusionRow
                      key={ex.position}
                      exclusion={ex}
                      onUnlock={handleUnlockTarget}
                    />
                  ))}
                </AnimatePresence>
              </div>
            )}
          </motion.div>
        )}

        {/* ── Roster Target tab ── */}
        {(isComposition || activeTab === "build") && (
          <motion.div
            key="build-tab"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="flex flex-col gap-4"
          >
            {!isComposition && !data.autoLocked && (data.topBuilds?.length ?? 0) > 0 ? (
              <TopBuildsPanel
                builds={data.topBuilds}
                maxBuilds={maxBuilds}
                targetBuild={targetBuild}
                onLock={handleLockBuild}
                onUnlock={handleUnlockTarget}
              />
            ) : (data.recommendedBuild ?? data.topBuilds?.[0]) ? (
              <BuildTargetPanel
                build={(data.recommendedBuild ?? data.topBuilds[0])!}
                autoLocked={data.autoLocked && !targetBuild}
              />
            ) : (
              <div className="glass-panel rounded-2xl p-6 flex flex-col items-center gap-3 text-center">
                <Target className="w-8 h-8 text-muted-foreground/40" />
                <p className="text-sm text-muted-foreground">
                  Your roster target will appear after your first few picks.
                </p>
              </div>
            )}
          </motion.div>
        )}

      </AnimatePresence>
    </div>
  );
}
