import { useDraft } from "@/context/DraftContext";
import { useAdpData } from "@/hooks/use-draft-api";
import { motion, AnimatePresence } from "framer-motion";

type Pos = "QB" | "RB" | "WR" | "TE";

const POS_CONFIG: Record<Pos, { color: string; bg: string; bar: string }> = {
  QB: { color: "text-violet-400",  bg: "bg-violet-500/10",  bar: "bg-violet-500" },
  RB: { color: "text-green-400",   bg: "bg-green-500/10",   bar: "bg-green-500"  },
  WR: { color: "text-orange-400",  bg: "bg-orange-500/10",  bar: "bg-orange-500" },
  TE: { color: "text-blue-400",    bg: "bg-blue-500/10",    bar: "bg-blue-500"   },
};

const POSITIONS: Pos[] = ["QB", "RB", "WR", "TE"];

function parsePlayerName(raw: string): { displayName: string } {
  const idx = raw.indexOf(" - ");
  if (idx !== -1) return { displayName: raw.slice(idx + 3) };
  return { displayName: raw };
}

export function MyTeamRoster() {
  const { state } = useDraft();
  const { data: adpResponse } = useAdpData();

  const playerMap = new Map<string, { team: string | null; rank: number; adp: number }>();
  for (const p of adpResponse?.players ?? []) {
    playerMap.set(p.name.toLowerCase(), { team: p.team, rank: p.rank ?? 0, adp: p.adp ?? 0 });
  }

  const grouped = state.picks.reduce((acc, pick) => {
    const pos = pick.position as Pos;
    if (!acc[pos]) acc[pos] = [];
    acc[pos].push(pick);
    return acc;
  }, {} as Record<Pos, typeof state.picks>);

  const totalPicks = state.picks.length;

  if (totalPicks === 0) {
    return (
      <div className="glass-panel rounded-2xl p-5 flex items-center justify-center min-h-[80px]">
        <p className="text-sm text-muted-foreground/40">Your roster will appear here as you draft.</p>
      </div>
    );
  }

  return (
    <div className="glass-panel rounded-2xl overflow-hidden">
      {/* Position colour bar */}
      <div className="flex h-1">
        {POSITIONS.map(pos => {
          const n = grouped[pos]?.length ?? 0;
          const pct = (n / totalPicks) * 100;
          return <div key={pos} className={`${POS_CONFIG[pos].bar} transition-all`} style={{ width: `${pct}%` }} />;
        })}
      </div>

      {/* Count summary row */}
      <div className="flex items-center justify-around px-4 py-3 border-b border-border/40">
        {POSITIONS.map(pos => (
          <div key={pos} className="flex flex-col items-center gap-0.5">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${POS_CONFIG[pos].color}`}>{pos}</span>
            <span className="text-lg font-display font-black text-foreground">{grouped[pos]?.length ?? 0}</span>
          </div>
        ))}
      </div>

      {/* Grouped player rows */}
      <div className="divide-y divide-border/30">
        <AnimatePresence initial={false}>
          {POSITIONS.map(pos => {
            const picks = grouped[pos];
            if (!picks?.length) return null;
            const cfg = POS_CONFIG[pos];
            return (
              <div key={pos}>
                <div className={`px-4 py-1.5 ${cfg.bg}`}>
                  <span className={`text-[11px] font-black uppercase tracking-widest ${cfg.color}`}>{pos}</span>
                </div>
                {picks.map((pick, idx) => {
                  const { displayName } = parsePlayerName(pick.playerName ?? "");
                  const info = playerMap.get(displayName.toLowerCase());
                  const team = info?.team ?? null;
                  const adpRank = info?.rank ?? 0;

                  return (
                    <motion.div
                      key={`${pick.round}-${idx}`}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.18, delay: idx * 0.025 }}
                      className="px-4 py-2.5 flex items-center gap-3 hover:bg-white/[0.02] transition-colors"
                    >
                      <div className={`w-0.5 h-7 rounded-full shrink-0 ${cfg.bar} opacity-50`} />

                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-foreground truncate leading-tight">{displayName}</p>
                        {team && (
                          <p className="text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider">{team}</p>
                        )}
                      </div>

                      <div className="shrink-0 text-right flex flex-col items-end gap-0.5">
                        {adpRank > 0 && (
                          <span className="text-[9px] text-muted-foreground/40 font-medium uppercase tracking-wider leading-none">ADP {adpRank}</span>
                        )}
                        <div>
                          <span className="text-[10px] text-muted-foreground/40 font-medium uppercase tracking-wider block leading-none mb-0.5">Rd</span>
                          <span className="text-sm font-display font-bold text-foreground">{pick.round}</span>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}
