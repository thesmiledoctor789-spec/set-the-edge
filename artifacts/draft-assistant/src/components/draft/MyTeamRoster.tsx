import { useDraft } from "@/context/DraftContext";
import { getPositionColorClass } from "@/lib/utils";
import { DraftPickPosition } from "@workspace/api-client-react/schemas";
import { LayoutGrid } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

export function MyTeamRoster() {
  const { state } = useDraft();

  // Group picks by position
  const grouped = state.picks.reduce((acc, pick) => {
    if (!acc[pick.position]) acc[pick.position] = [];
    acc[pick.position].push(pick);
    return acc;
  }, {} as Record<string, typeof state.picks>);

  const positions: DraftPickPosition[] = ["QB", "RB", "WR", "TE"];

  return (
    <div className="glass-panel rounded-2xl p-5">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-lg font-display font-semibold flex items-center gap-2">
          <LayoutGrid className="w-5 h-5 text-muted-foreground" /> My Roster
        </h3>
        <span className="bg-secondary text-secondary-foreground text-xs font-bold px-2.5 py-1 rounded-full">
          {state.picks.length} / {state.totalRounds}
        </span>
      </div>

      <div className="space-y-4">
        {positions.map(pos => {
          const picks = grouped[pos] || [];
          const count = picks.length;
          
          return (
            <div key={pos} className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className={`text-sm font-bold ${getPositionColorClass(pos, false)}`}>
                  {pos} <span className="text-muted-foreground font-normal ml-1">({count})</span>
                </span>
                <div className="h-px flex-1 bg-border/50 mx-3"></div>
              </div>
              
              <div className="flex flex-wrap gap-2 min-h-[32px]">
                <AnimatePresence>
                  {picks.length === 0 ? (
                    <motion.span 
                      initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                      className="text-xs text-muted-foreground/50 italic px-1 py-1"
                    >
                      Empty
                    </motion.span>
                  ) : (
                    picks.map((pick, idx) => (
                      <motion.div
                        key={`${pick.round}-${idx}`}
                        initial={{ opacity: 0, scale: 0.8, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        className={`text-xs font-medium px-2.5 py-1.5 rounded-md border ${getPositionColorClass(pos, false).replace('text-', 'border-')}/30 bg-background flex items-center gap-1.5 shadow-sm`}
                      >
                        <span className="text-muted-foreground text-[10px]">R{pick.round}</span>
                        <span className="text-foreground truncate max-w-[100px]">{pick.playerName}</span>
                      </motion.div>
                    ))
                  )}
                </AnimatePresence>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
