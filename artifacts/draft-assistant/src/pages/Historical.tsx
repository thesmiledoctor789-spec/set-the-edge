import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { useHistoricalDataRates } from "@/hooks/use-draft-api";
import { formatPercentage } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Database, CheckCircle, TrendingUp, Target, Trophy, Medal, Star,
} from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend } from 'recharts';

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
const POSITION_COLORS: Record<string, string> = {
  QB: "hsl(var(--pos-qb))",
  RB: "hsl(var(--pos-rb))",
  WR: "hsl(var(--pos-te))",
  TE: "hsl(var(--pos-wr))",
};

const ALL_SEASONS = [
  { key: "BBM2", label: "BBM II", year: 2021, shortLabel: "2021" },
  { key: "BBM3", label: "BBM III", year: 2022, shortLabel: "2022" },
  { key: "BBM4", label: "BBM IV", year: 2023, shortLabel: "2023" },
  { key: "BBM5", label: "BBM V", year: 2024, shortLabel: "2024" },
] as const;

export function Historical() {
  const [selectedSeasons, setSelectedSeasons] = useState<string[]>(["BBM2", "BBM3", "BBM4", "BBM5"]);

  const toggleSeason = (key: string) => {
    setSelectedSeasons(prev => {
      if (prev.includes(key)) {
        if (prev.length === 1) return prev;
        return prev.filter(s => s !== key);
      }
      return [...prev, key].sort();
    });
  };

  const { data, isLoading, isError } = useHistoricalDataRates(
    selectedSeasons.length === 4 ? undefined : selectedSeasons
  );

  const roundRateChartData = data?.roundPositionRates
    ? Object.entries(data.roundPositionRates)
        .filter(([r]) => parseInt(r) >= 1 && parseInt(r) <= 12)
        .sort(([a], [b]) => parseInt(a) - parseInt(b))
        .map(([round, rates]) => ({
          round: `Rd ${round}`,
          QB: (rates as Record<string, { advanceRate: number | null }>).QB?.advanceRate ?? null,
          RB: (rates as Record<string, { advanceRate: number | null }>).RB?.advanceRate ?? null,
          WR: (rates as Record<string, { advanceRate: number | null }>).WR?.advanceRate ?? null,
          TE: (rates as Record<string, { advanceRate: number | null }>).TE?.advanceRate ?? null,
        }))
    : [];

  const sortedCompositions = data?.data
    ? [...data.data].sort((a, b) => b.advanceRate - a.advanceRate).slice(0, 10)
    : [];

  const baselines = data?.trueBaselines;
  const totalTeams = data?.totalTeams;
  const seasonSummaries = data?.seasonSummaries as Record<string, { label: string; year: number; totalTeams: number; advanceRate: number }> | undefined;

  const isAllSelected = selectedSeasons.length === 4;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />

      <main className="flex-1 w-full max-w-7xl mx-auto p-4 pb-16 sm:p-6 sm:pb-16 lg:p-8 lg:pb-16">
        <div className="mb-6">
          <h1 className="text-3xl font-display font-bold flex items-center gap-3">
            <Database className="w-8 h-8 text-primary" />
            Historical Best Ball Data
          </h1>
          <p className="text-muted-foreground mt-2 max-w-2xl">
            Real playoff rates from 1.96M Underdog Best Ball Mania teams (BBM II in 2021 through BBM V in 2024).
          </p>
        </div>

        <div className="space-y-8">

          {/* Season Filter */}
          <div>
            <p className="text-xs text-muted-foreground uppercase tracking-wider font-semibold mb-3">Filter by Season</p>
            <div className="flex flex-wrap gap-2 items-center">
              <button
                onClick={() => setSelectedSeasons(["BBM2", "BBM3", "BBM4", "BBM5"])}
                className={`px-4 py-2 rounded-full text-sm font-semibold border transition-all duration-150 ${
                  isAllSelected
                    ? "bg-primary text-primary-foreground border-primary shadow-sm"
                    : "bg-secondary/50 text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
                }`}
              >
                All Seasons
              </button>
              <div className="w-px h-6 bg-border mx-1" />
              {ALL_SEASONS.map(s => {
                const active = selectedSeasons.includes(s.key);
                return (
                  <button
                    key={s.key}
                    onClick={() => toggleSeason(s.key)}
                    className={`px-4 py-2 rounded-full text-sm font-semibold border transition-all duration-150 ${
                      active
                        ? "bg-primary/20 text-primary border-primary/60 shadow-sm"
                        : "bg-secondary/50 text-muted-foreground border-border hover:border-primary/40 hover:text-foreground"
                    }`}
                  >
                    {s.label}
                    <span className="ml-1.5 text-xs opacity-70">{s.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Data quality banner */}
          <div className="flex items-start gap-3 bg-green-500/10 border border-green-500/30 rounded-xl px-4 py-4 max-w-4xl">
            <CheckCircle className="w-5 h-5 text-green-400 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-green-300 mb-1">
                Full-Field Data: {selectedSeasons.map(k => ({ BBM2: "BBM II", BBM3: "BBM III", BBM4: "BBM IV", BBM5: "BBM V" }[k])).join(" + ")}
              </p>
              <p className="text-muted-foreground">
                {isLoading ? "Loading..." : (
                  <>
                    <strong className="text-foreground">{totalTeams?.toLocaleString() ?? " "} teams</strong> from
                    Underdog's BBM II to V public data. On average, <strong className="text-foreground">1 in 6 teams</strong> makes the playoffs (16.67%).
                  </>
                )}
              </p>
            </div>
          </div>

          {isLoading ? (
            <div className="glass-panel p-12 rounded-2xl flex flex-col items-center justify-center text-primary">
              <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mb-4"></div>
              Loading historical data...
            </div>
          ) : isError || !data ? (
            <div className="glass-panel p-12 rounded-2xl flex flex-col items-center justify-center text-destructive border-destructive/20 bg-destructive/5">
              <Database className="w-12 h-12 mb-4" />
              <h3 className="text-xl font-bold">Couldn't load historical data</h3>
              <p className="text-muted-foreground">The data is unavailable right now. Please try again in a moment.</p>
            </div>
          ) : (
            <div className="space-y-8">

              {/* Playoff rate baselines */}
              <div>
                <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                  Historical Playoff Rates
                </h2>
                <div className="grid grid-cols-3 gap-4 max-w-2xl">
                  {[
                    { label: "Make Playoffs", value: baselines?.playoffs ?? 16.7, icon: Star, color: "text-green-400", bgColor: "bg-green-500/10 border-green-500/20", note: "1 in 6 teams advance" },
                    { label: "Make Semis", value: baselines?.semiFinals ?? 1.28, icon: Medal, color: "text-blue-400", bgColor: "bg-blue-500/10 border-blue-500/20", note: "1 in 78 teams" },
                    { label: "Make Finals", value: baselines?.finals ?? 0.08, icon: Trophy, color: "text-amber-400", bgColor: "bg-amber-500/10 border-amber-500/20", note: "1 in 1,250 teams" },
                  ].map(tier => (
                    <div key={tier.label} className={`glass-panel rounded-2xl p-4 border ${tier.bgColor}`}>
                      <div className="flex items-center gap-2 mb-2">
                        <tier.icon className={`w-4 h-4 ${tier.color}`} />
                        <p className="text-xs text-muted-foreground uppercase tracking-wider">{tier.label}</p>
                      </div>
                      <p className={`text-3xl font-display font-bold ${tier.color}`}>{tier.value}%</p>
                      <p className="text-xs text-muted-foreground mt-1">{tier.note}</p>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-2 max-w-2xl">
                  Source: Underdog Best Ball Mania public data (BBM II to V, 2021 to 2024).
                </p>
              </div>

              {/* Per-season team counts */}
              <div>
                <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                  Season Coverage
                </h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {selectedSeasons.map(key => {
                    const summary = seasonSummaries?.[key];
                    const seasonMeta = ALL_SEASONS.find(s => s.key === key);
                    return (
                      <div key={key} className="glass-panel rounded-2xl p-4 border border-primary/10">
                        <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{seasonMeta?.label} ({seasonMeta?.year})</p>
                        <p className="text-2xl font-display font-bold text-foreground">
                          {summary?.totalTeams?.toLocaleString() ?? " "}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">teams · 1 in 6 advance</p>
                      </div>
                    );
                  })}
                  {selectedSeasons.length > 1 && (
                    <div className="glass-panel rounded-2xl p-4 border border-primary/20 bg-primary/5">
                      <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Combined Total</p>
                      <p className="text-2xl font-display font-bold text-primary">
                        {totalTeams?.toLocaleString() ?? " "}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">across {selectedSeasons.length} seasons</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Round-by-Round chart */}
              {roundRateChartData.length > 0 && (
                <Card className="glass-panel">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Target className="w-5 h-5 text-accent" /> Playoff Rate by Position and Round
                    </CardTitle>
                    <CardDescription>
                      {isAllSelected ? "Combined BBM II to V" : selectedSeasons.map(k => ({ BBM2: "BBM II", BBM3: "BBM III", BBM4: "BBM IV", BBM5: "BBM V" }[k])).join(" + ")}. Shows what % of teams that picked each position in a given round made the playoffs.
                      {selectedSeasons.length > 1 && " (weighted average across selected seasons)"}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="h-[320px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={roundRateChartData}
                        margin={{ top: 10, right: 20, left: -10, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                        <XAxis dataKey="round" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                        <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={v => `${v}%`} domain={[0, 25]} />
                        <Tooltip
                          cursor={{ fill: 'hsl(var(--secondary))' }}
                          contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                          formatter={(v: number, name: string) => [`${v?.toFixed(1) ?? ' '}% made playoffs`, name]}
                        />
                        <Legend />
                        {POSITIONS.map(pos => (
                          <Bar key={pos} dataKey={pos} fill={POSITION_COLORS[pos]} radius={[3, 3, 0, 0]} maxBarSize={20} />
                        ))}
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              )}

              {/* Top build compositions */}
              {sortedCompositions.length > 0 && (
                <div>
                  <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4" />
                    Top Roster Builds by Playoff Rate
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {sortedCompositions.map((comp, i) => {
                      const rate = comp.advanceRate;
                      const baseline = baselines?.playoffs ?? 16.67;
                      const delta = rate - baseline;
                      const deltaColor = delta > 0 ? "text-green-400" : delta < 0 ? "text-red-400" : "text-muted-foreground";
                      const isElite = rate >= 20;
                      return (
                        <div
                          key={comp.buildCode ?? i}
                          className={`glass-panel rounded-2xl p-4 border transition-colors ${isElite ? "border-primary/30 bg-primary/5" : "border-border/40"}`}
                        >
                          <div className="flex items-start justify-between gap-2 mb-3">
                            <div className="flex flex-wrap gap-1.5">
                              {(["QB","RB","WR","TE"] as const).map(pos => {
                                const count = (comp as Record<string, unknown>)[pos.toLowerCase()] as number;
                                if (!count) return null;
                                return (
                                  <span
                                    key={pos}
                                    className="text-xs font-bold px-2 py-0.5 rounded-md"
                                    style={{ color: POSITION_COLORS[pos], backgroundColor: `${POSITION_COLORS[pos]}22`, border: `1px solid ${POSITION_COLORS[pos]}44` }}
                                  >
                                    {count}{pos}
                                  </span>
                                );
                              })}
                            </div>
                            {isElite && <Star className="w-4 h-4 text-primary shrink-0" />}
                          </div>
                          <div className="flex items-end justify-between">
                            <div>
                              <p className="text-2xl font-display font-bold text-foreground">{formatPercentage(rate / 100)}</p>
                              <p className="text-xs text-muted-foreground">playoff rate</p>
                            </div>
                            <div className="text-right">
                              <p className={`text-sm font-semibold ${deltaColor}`}>
                                {delta > 0 ? "+" : ""}{delta.toFixed(1)}% vs avg
                              </p>
                              <p className="text-xs text-muted-foreground">{(comp.totalTeams ?? 0).toLocaleString()} teams</p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

            </div>
          )}

        </div>
      </main>
    </div>
  );
}
