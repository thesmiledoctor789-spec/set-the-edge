import { useEffect, useState } from "react";
import { useDraft } from "@/context/DraftContext";
import { getPositionColorClass } from "@/lib/utils";
import { Trophy, Undo2, RotateCcw } from "lucide-react";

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

type SeasonRow = {
  key: string;
  label: string;
  year: number;
  team: SimilarTeam | null;
};

const SEASON_ORDER = ["BBM2", "BBM3", "BBM4", "BBM5"];
const SEASON_LABELS: Record<string, string> = {
  BBM2: "BBM II (2021)",
  BBM3: "BBM III (2022)",
  BBM4: "BBM IV (2023)",
  BBM5: "BBM V (2024)",
};
const SEASON_YEARS: Record<string, number> = { BBM2: 2021, BBM3: 2022, BBM4: 2023, BBM5: 2024 };

function buildFromPicks(picks: Array<{ position: string }>) {
  const counts = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of picks) {
    const pos = p.position as keyof typeof counts;
    if (pos in counts) counts[pos]++;
  }
  return counts;
}

function fmtAR(rate: number | null | undefined): string {
  if (rate == null) return "—";
  return `${rate.toFixed(1)}%`;
}

export function DraftSummary() {
  const { state, undoLastPick, resetDraft } = useDraft();
  const [similarData, setSimilarData] = useState<SimilarTeamsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  // Group by season, pick the best match per season (exact first, then lowest distance)
  const seasonRows: SeasonRow[] = SEASON_ORDER.map(key => {
    const teams = similarData?.similarTeams.filter(t => t.season === key) ?? [];
    const exact = teams.find(t => t.isExact);
    const best = exact ?? teams.sort((a, b) => a.distance - b.distance)[0] ?? null;
    return { key, label: SEASON_LABELS[key], year: SEASON_YEARS[key], team: best };
  });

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
                {state.totalRounds} rounds · {state.totalTeams}-team league · Pick {state.draftPosition}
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

        <div className="bg-primary/5 border border-primary/20 rounded-xl px-4 py-3 mb-6 flex items-center gap-4">
          <div>
            <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider">Your Build</p>
            <p className="text-2xl font-display font-bold text-primary">{buildStr}</p>
          </div>
          <div className="flex gap-3 flex-wrap">
            {(["QB", "RB", "WR", "TE"] as const).map(pos => (
              <div key={pos} className="text-center">
                <p className={`text-xs font-bold uppercase tracking-wider ${getPositionColorClass(pos, false)}`}>{pos}</p>
                <p className="text-xl font-display font-bold text-foreground">{build[pos]}</p>
              </div>
            ))}
          </div>
        </div>

        <h3 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">How Your Build Stacks Up</h3>

        {loading ? (
          <div className="space-y-3 animate-pulse">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-16 bg-secondary/50 rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <div className="text-sm text-destructive/80 bg-destructive/10 rounded-xl p-4">
            Could not load historical data.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {seasonRows.map(row => {
              const t = row.team;
              const ar = t?.r1AdvanceRate ?? null;
              const isAbove = ar != null && ar >= baselineAR;
              const isExact = t?.isExact ?? false;
              return (
                <div
                  key={row.key}
                  className={`rounded-xl p-4 border ${isExact ? "border-primary/30 bg-primary/5" : "border-border/40 bg-secondary/20"}`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">{row.label}</p>
                      {t ? (
                        <p className={`text-xs mt-0.5 font-mono ${isExact ? "text-primary font-bold" : "text-muted-foreground"}`}>
                          {t.QB}-{t.RB}-{t.WR}-{t.TE}
                          {!isExact && <span className="ml-1 text-muted-foreground/50">(±{t.distance})</span>}
                          {isExact && <span className="ml-1 text-primary/60">exact</span>}
                        </p>
                      ) : (
                        <p className="text-xs mt-0.5 text-muted-foreground/50">No match found</p>
                      )}
                    </div>
                    <div className="text-right">
                      {ar != null ? (
                        <>
                          <p className={`text-2xl font-display font-bold ${isAbove ? "text-success" : "text-destructive/80"}`}>
                            {fmtAR(ar)}
                          </p>
                          <p className="text-[10px] text-muted-foreground">R1 advance rate</p>
                          {t?.r2AdvanceRate != null && (
                            <p className="text-[10px] text-muted-foreground mt-0.5">R2: {fmtAR(t.r2AdvanceRate)}</p>
                          )}
                        </>
                      ) : (
                        <p className="text-lg text-muted-foreground font-display font-bold">—</p>
                      )}
                    </div>
                  </div>
                  {t && t.r1Teams > 0 && (
                    <p className="text-[10px] text-muted-foreground/50 mt-2">
                      {t.r1Teams.toLocaleString()} teams · baseline {baselineAR.toFixed(1)}%
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
