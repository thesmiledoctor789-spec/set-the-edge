import { motion } from "framer-motion";
import { useDraft } from "@/context/DraftContext";
import { useLiveAdvisor } from "@/hooks/use-draft-api";
import { formatPercentage, getAdvanceRateColorClass, calculateOverallPick } from "@/lib/utils";
import { TrendingUp, Clock, AlertCircle, Target } from "lucide-react";

export function MetricsHeader() {
  const { state } = useDraft();
  const { data, isLoading, isError } = useLiveAdvisor();

  const currentPickOverall = calculateOverallPick(state.currentRound, state.draftPosition, state.totalTeams);
  const picksLeft = state.totalRounds - state.picks.length;

  const advanceRate       = data?.currentAdvanceRate ?? null;
  const sampleCount       = data?.matchingTeams ?? 0;
  const isGenericFiltering = data?.isGenericFiltering ?? false;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
      <div className="col-span-2 md:col-span-1 glass-panel rounded-2xl p-5 flex flex-col justify-center relative overflow-hidden">
        <div className="absolute -right-4 -top-4 w-24 h-24 bg-primary/10 rounded-full blur-2xl"></div>
        <p className="text-sm font-medium text-muted-foreground flex items-center gap-1.5 mb-1">
          <TrendingUp className="w-4 h-4 text-primary" />
          Predicted Advance Rate
        </p>

        {isLoading ? (
          <div className="h-12 w-24 bg-muted/50 rounded-lg animate-pulse mt-1"></div>
        ) : isError || advanceRate === null ? (
          <div className="flex items-center gap-2 text-destructive mt-2">
            <AlertCircle className="w-5 h-5" />
            <span className="text-sm">Data unavailable</span>
          </div>
        ) : (
          <div className="min-w-0">
            <motion.div
              key={advanceRate}
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className={`text-4xl font-display font-black tracking-tighter truncate ${getAdvanceRateColorClass(advanceRate).split(' ')[0]}`}
            >
              {formatPercentage(advanceRate)}
            </motion.div>
            {isGenericFiltering ? (
              <p className="text-[10px] text-muted-foreground/60 mt-1 font-medium">
                build-based estimate
              </p>
            ) : sampleCount > 0 ? (
              <p className="text-[10px] text-muted-foreground/60 mt-1 font-medium">
                {sampleCount.toLocaleString()} historical teams
              </p>
            ) : null}
          </div>
        )}

        {!isError && !isLoading && advanceRate !== null && (
          <p className="text-[10px] text-muted-foreground/40 mt-1 font-medium uppercase tracking-wider">
            BBM II–V filter data
          </p>
        )}
      </div>

      <div className="glass-panel rounded-2xl p-5 flex flex-col justify-center gap-1">
        <p className="text-sm font-medium text-muted-foreground mb-1 flex items-center gap-1.5">
          <Target className="w-4 h-4" />
          Current Status
        </p>
        <p className="text-3xl font-display font-bold text-foreground leading-tight">
          Round {state.currentRound}
        </p>
        <p className="text-sm text-muted-foreground font-medium">
          Overall Pick #{currentPickOverall}
        </p>
      </div>

      <div className="glass-panel rounded-2xl p-5 flex flex-col justify-center">
        <p className="text-sm font-medium text-muted-foreground flex items-center gap-1.5 mb-1">
          <Clock className="w-4 h-4" />
          Draft Progress
        </p>
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-display font-bold text-foreground">{picksLeft}</span>
          <span className="text-sm text-muted-foreground font-medium">picks left</span>
        </div>
        <div className="w-full h-1.5 bg-secondary rounded-full mt-3 overflow-hidden">
          <motion.div
            className="h-full bg-primary"
            initial={{ width: 0 }}
            animate={{ width: `${(state.picks.length / state.totalRounds) * 100}%` }}
            transition={{ duration: 0.5 }}
          />
        </div>
      </div>
    </div>
  );
}
