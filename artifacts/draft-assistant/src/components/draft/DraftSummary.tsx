import { useEffect, useState } from "react";
import { useDraft } from "@/context/DraftContext";
import { getPositionColorClass } from "@/lib/utils";
import { Trophy, Undo2, RotateCcw, TrendingUp, Users, ChevronDown, ChevronUp } from "lucide-react";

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
  const [showAllPicks, setShowAllPicks] = useState(false);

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
      .then(d => {
        setSimilarData(d);
        setLoading(false);
      })
      .catch(err => {
        setError(String(err));
        setLoading(false);
      });
  }, [buildStr, state.totalRounds]);

  const picks = state.picks;
  const earlyPicks = picks.slice(0, 5);
  const remainingPicks = picks.slice(5);

  const baselineAR = similarData?.trueBaseline ?? 16.67;
  const bestMatchAR = similarData?.similarTeams[0]?.r1AdvanceRate ?? null;
  const exactMatchTeams = similarData?.similarTeams.filter(t => t.isExact) ?? [];
  const avgExactAR = exactMatchTeams.length > 0
    ? exactMatchTeams.reduce((s, t) => s + t.r1AdvanceRate, 0) / exactMatchTeams.length
    : null;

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

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {(["QB", "RB", "WR", "TE"] as const).map(pos => (
            <div key={pos} className={`rounded-xl p-3 border ${getPositionColorClass(pos, true).includes("bg-") ? "" : ""} bg-secondary/30 border-border/50`}>
              <p className={`text-xs font-bold uppercase tracking-wider mb-1 ${getPositionColorClass(pos, false)}`}>{pos}</p>
              <p className="text-3xl font-display font-bold text-foreground">{build[pos]}</p>
              <p className="text-[10px] text-muted-foreground mt-1 uppercase tracking-wider">
                {pos === "QB" ? "Quarterbacks" : pos === "RB" ? "Running Backs" : pos === "WR" ? "Wide Receivers" : "Tight Ends"}
              </p>
            </div>
          ))}
        </div>

        <div className="bg-primary/5 border border-primary/20 rounded-xl px-4 py-3 flex items-center justify-between flex-wrap gap-2">
          <div>
            <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider">Your Build</p>
            <p className="text-lg font-display font-bold text-primary">{buildStr}</p>
          </div>
          {avgExactAR !== null && (
            <div className="text-right">
              <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider">Historical Advance Rate</p>
              <p className={`text-lg font-display font-bold ${avgExactAR >= baselineAR ? "text-success" : "text-destructive"}`}>
                {avgExactAR.toFixed(1)}%
                <span className="text-xs font-normal text-muted-foreground ml-1">(baseline {baselineAR.toFixed(1)}%)</span>
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="glass-panel rounded-2xl p-6">
        <h3 className="text-base font-display font-semibold mb-4 flex items-center gap-2">
          <Users className="w-4 h-4 text-muted-foreground" /> Your Roster
        </h3>
        <div className="space-y-1.5">
          {earlyPicks.map((pick, i) => (
            <div key={i} className="flex items-center gap-3 py-1.5 border-b border-border/30 last:border-0">
              <span className="text-xs font-mono text-muted-foreground w-5 text-right shrink-0">
                R{pick.round}
              </span>
              <span className={`text-xs font-bold w-6 text-center ${getPositionColorClass(pick.position, false)}`}>
                {pick.position}
              </span>
              <span className="text-sm text-foreground font-medium truncate">
                {pick.playerName ?? `${pick.position} (unnamed)`}
              </span>
            </div>
          ))}
          {remainingPicks.length > 0 && (
            <>
              {showAllPicks && remainingPicks.map((pick, i) => (
                <div key={i + 5} className="flex items-center gap-3 py-1.5 border-b border-border/30 last:border-0">
                  <span className="text-xs font-mono text-muted-foreground w-5 text-right shrink-0">
                    R{pick.round}
                  </span>
                  <span className={`text-xs font-bold w-6 text-center ${getPositionColorClass(pick.position, false)}`}>
                    {pick.position}
                  </span>
                  <span className="text-sm text-foreground font-medium truncate">
                    {pick.playerName ?? `${pick.position} (unnamed)`}
                  </span>
                </div>
              ))}
              <button
                onClick={() => setShowAllPicks(v => !v)}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors mt-1"
              >
                {showAllPicks ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {showAllPicks ? "Show less" : `Show ${remainingPicks.length} more picks`}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="glass-panel rounded-2xl p-6">
        <h3 className="text-base font-display font-semibold mb-1 flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-muted-foreground" /> Similar Historical Teams (BBM II–V)
        </h3>
        <p className="text-xs text-muted-foreground mb-4">
          Compositions from BBM II–V with similar builds to yours — sorted by closeness, then sample size.
        </p>

        {loading ? (
          <div className="space-y-2 animate-pulse">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-12 bg-secondary/50 rounded-xl"></div>
            ))}
          </div>
        ) : error ? (
          <div className="text-sm text-destructive/80 bg-destructive/10 rounded-xl p-4">
            Could not load similar teams data.
          </div>
        ) : similarData && similarData.similarTeams.length > 0 ? (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-xs min-w-[520px]">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left text-muted-foreground font-semibold py-2 pr-4 uppercase tracking-wider">Season</th>
                  <th className="text-left text-muted-foreground font-semibold py-2 pr-4 uppercase tracking-wider">Build</th>
                  <th className="text-right text-muted-foreground font-semibold py-2 pr-4 uppercase tracking-wider">Teams</th>
                  <th className="text-right text-muted-foreground font-semibold py-2 pr-4 uppercase tracking-wider">R1 AR%</th>
                  <th className="text-right text-muted-foreground font-semibold py-2 pr-4 uppercase tracking-wider">R2 AR%</th>
                  <th className="text-right text-muted-foreground font-semibold py-2 uppercase tracking-wider">Similarity</th>
                </tr>
              </thead>
              <tbody>
                {similarData.similarTeams.map((team, i) => (
                  <tr
                    key={i}
                    className={`border-b border-border/20 last:border-0 hover:bg-secondary/20 transition-colors ${
                      team.isExact ? "bg-primary/3" : ""
                    }`}
                  >
                    <td className="py-2.5 pr-4">
                      <div className="flex items-center gap-1.5">
                        {team.isExact && (
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                        )}
                        <span className="text-foreground/80">{team.label}</span>
                      </div>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className={`font-bold font-mono ${team.isExact ? "text-primary" : "text-foreground"}`}>
                        {team.QB}-{team.RB}-{team.WR}-{team.TE}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-right text-muted-foreground">
                      {team.r1Teams.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 text-right">
                      <span className={`font-bold ${
                        team.r1AdvanceRate >= baselineAR + 1 ? "text-success" :
                        team.r1AdvanceRate >= baselineAR - 1 ? "text-foreground" :
                        "text-destructive/80"
                      }`}>
                        {fmtAR(team.r1AdvanceRate)}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-right text-muted-foreground">
                      {fmtAR(team.r2AdvanceRate)}
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="flex flex-col items-end gap-0.5">
                        {team.similarities.map((s, j) => (
                          <span key={j} className="text-muted-foreground/70 text-[10px]">{s}</span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {bestMatchAR !== null && (
              <p className="text-[10px] text-muted-foreground/60 mt-3 text-right">
                Baseline {baselineAR.toFixed(1)}% · {similarData.totalFound} compositions found across BBM II–V
              </p>
            )}
          </div>
        ) : (
          <div className="text-sm text-muted-foreground text-center py-8">
            No historical compositions found within 4 positions of your build.
          </div>
        )}
      </div>
    </div>
  );
}
