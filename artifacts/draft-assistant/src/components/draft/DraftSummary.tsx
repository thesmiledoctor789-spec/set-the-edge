import { useEffect, useState } from "react";
import { useDraft } from "@/context/DraftContext";
import { useLiveAdvisor } from "@/hooks/use-draft-api";
import { getPositionColorClass } from "@/lib/utils";
import { Trophy, Undo2, RotateCcw, Tag, ChevronDown } from "lucide-react";
import { MyTeamRoster } from "./MyTeamRoster";
import { motion, AnimatePresence } from "framer-motion";

type SimilarTeam = {
  season: string;
  label: string;
  year: number;
  build: string;
  QB: number; RB: number; WR: number; TE: number;
  r1Teams: number;
  r1AdvanceRate: number;
  r2AdvanceRate: number | null;
  r3AdvanceRate: number | null;
  distance: number;
  similarities: string[];
  isExact: boolean;
};

type SimilarTeamsResponse = {
  similarTeams: SimilarTeam[];
  userBuild: { QB: number; RB: number; WR: number; TE: number; build: string };
  totalFound: number;
  trueBaseline: number;
};

type StrategyTag = { label: string; color: string };

function buildFromPicks(picks: Array<{ position: string }>) {
  const counts = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of picks) {
    const pos = p.position as keyof typeof counts;
    if (pos in counts) counts[pos]++;
  }
  return counts;
}

function getStrategyTags(picks: Array<{ position: string; round: number }>): StrategyTag[] {
  const tags: StrategyTag[] = [];

  const firstRound = (pos: string) => {
    const p = picks.find(pk => pk.position === pos);
    return p ? p.round : null;
  };

  const countInRounds = (pos: string, maxRound: number) =>
    picks.filter(p => p.position === pos && p.round <= maxRound).length;

  const rb1 = firstRound("RB");
  const wr1 = firstRound("WR");
  const qb1 = firstRound("QB");
  const te1 = firstRound("TE");

  if (rb1 === 1)                             tags.push({ label: "Hero RB",      color: "bg-green-500/15 text-green-400 border-green-500/30" });
  if (rb1 === null || (rb1 && rb1 >= 7))     tags.push({ label: "Zero RB",      color: "bg-orange-500/15 text-orange-400 border-orange-500/30" });
  if (countInRounds("WR", 4) >= 3)           tags.push({ label: "WR Heavy",     color: "bg-orange-500/15 text-orange-400 border-orange-500/30" });
  if (qb1 !== null && qb1 <= 3)             tags.push({ label: "Elite QB",     color: "bg-violet-500/15 text-violet-400 border-violet-500/30" });
  if (qb1 !== null && qb1 >= 10)            tags.push({ label: "Late QB",      color: "bg-violet-500/15 text-violet-400 border-violet-500/30" });
  if (te1 !== null && te1 <= 3)             tags.push({ label: "TE Premium",   color: "bg-blue-500/15 text-blue-400 border-blue-500/30" });
  if (te1 === null || (te1 && te1 >= 9))    tags.push({ label: "Late TE",      color: "bg-blue-500/15 text-blue-400 border-blue-500/30" });
  if (wr1 !== null && wr1 === 1)            tags.push({ label: "WR1 Early",    color: "bg-orange-500/15 text-orange-400 border-orange-500/30" });

  if (tags.length === 0)                     tags.push({ label: "Balanced",     color: "bg-secondary text-secondary-foreground border-border" });

  return tags;
}

function weightedAR(teams: SimilarTeam[]): number | null {
  let totalWeight = 0;
  let weightedSum = 0;
  for (const t of teams) {
    if (t.r1Teams > 0) {
      weightedSum += t.r1AdvanceRate * t.r1Teams;
      totalWeight += t.r1Teams;
    }
  }
  return totalWeight > 0 ? weightedSum / totalWeight : null;
}

export function DraftSummary() {
  const { state, undoLastPick, resetDraft } = useDraft();
  const { data: advisorData } = useLiveAdvisor();
  const [similarData, setSimilarData] = useState<SimilarTeamsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRoster, setShowRoster] = useState(false);

  const build = buildFromPicks(state.picks);
  const buildStr = `${build.QB}-${build.RB}-${build.WR}-${build.TE}`;

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch(`/api/draft/similar-teams?build=${buildStr}&totalRounds=${state.totalRounds}`)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<SimilarTeamsResponse>;
      })
      .then(d => { setSimilarData(d); setLoading(false); })
      .catch(err => { setError(String(err)); setLoading(false); });
  }, [buildStr, state.totalRounds]);

  const baselineAR = similarData?.trueBaseline ?? 16.67;
  // Use the live advisor's pick-conditioned AR (reflects when picks were made, not just what)
  const overallAR = advisorData?.currentAdvanceRate ?? null;
  const isAboveBaseline = overallAR !== null && overallAR >= baselineAR;
  const strategyTags = getStrategyTags(state.picks);

  return (
    <div className="min-h-[calc(100vh-80px)] flex flex-col gap-6">
      <div className="glass-panel rounded-2xl p-6 border-primary/20">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center">
              <Trophy className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h2 className="text-xl font-display font-bold text-foreground">Draft Complete</h2>
              <p className="text-sm text-muted-foreground">
                {state.totalRounds} rounds · {state.totalTeams}-team league
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={undoLastPick}
              className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-secondary hover:bg-secondary/80 text-foreground transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo
            </button>
            <button
              onClick={resetDraft}
              className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" /> New Draft
            </button>
          </div>
        </div>

        {/* Build + Overall AR */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
          <div className="bg-primary/5 border border-primary/20 rounded-xl px-4 py-3">
            <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-2">Your Build</p>
            <p className="text-3xl font-display font-bold text-primary mb-2">{buildStr}</p>
            <div className="flex gap-3">
              {(["QB", "RB", "WR", "TE"] as const).map(pos => (
                <div key={pos} className="text-center">
                  <p className={`text-[10px] font-bold uppercase tracking-wider ${getPositionColorClass(pos, false)}`}>{pos}</p>
                  <p className="text-lg font-display font-bold text-foreground">{build[pos]}</p>
                </div>
              ))}
            </div>
          </div>

          <div className={`rounded-xl px-4 py-3 border ${isAboveBaseline ? "bg-success/5 border-success/20" : overallAR === null ? "bg-secondary/30 border-border/30" : "bg-destructive/5 border-destructive/20"}`}>
            <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-2">Playoff Odds</p>
            {overallAR === null ? (
              <div className="h-10 w-20 bg-muted/50 rounded animate-pulse" />
            ) : (
              <>
                <p className={`text-3xl font-display font-bold ${isAboveBaseline ? "text-success" : "text-destructive/80"}`}>
                  {overallAR.toFixed(1)}%
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  avg is {baselineAR.toFixed(1)}% · based on when you picked each position
                </p>
              </>
            )}
          </div>
        </div>

        {/* Strategy Tags */}
        <div className="mb-2">
          <div className="flex items-center gap-2 mb-3">
            <Tag className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-bold text-muted-foreground uppercase tracking-wider">Draft Strategy</h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {strategyTags.map(tag => (
              <span
                key={tag.label}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border ${tag.color}`}
              >
                {tag.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Collapsible roster */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <button
          onClick={() => setShowRoster(v => !v)}
          className="w-full flex items-center justify-between px-5 py-4 hover:bg-white/[0.02] transition-colors"
        >
          <span className="text-sm font-bold text-foreground">Your Team</span>
          <ChevronDown
            className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${showRoster ? "rotate-180" : ""}`}
          />
        </button>
        <AnimatePresence initial={false}>
          {showRoster && (
            <motion.div
              key="roster"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeInOut" }}
              className="overflow-hidden"
            >
              <div className="border-t border-border/40">
                <MyTeamRoster />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
