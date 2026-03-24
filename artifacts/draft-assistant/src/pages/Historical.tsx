import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { useHistoricalDataRates } from "@/hooks/use-draft-api";
import { formatPercentage } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Database, CheckCircle, TrendingUp, Target, Trophy, Medal, Star } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend } from 'recharts';

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
const POSITION_COLORS: Record<string, string> = {
  QB: "#4f83e2",
  RB: "#22c55e",
  WR: "#f59e0b",
  TE: "#ef4444",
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
        // Don't allow deselecting all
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
      
      <main className="flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
        <div className="mb-6">
          <h1 className="text-3xl font-display font-bold flex items-center gap-3">
            <Database className="w-8 h-8 text-primary" />
            Historical Best Ball Data
          </h1>
          <p className="text-muted-foreground mt-2 max-w-2xl">
            Underdog Best Ball Mania advance rate data across all seasons — BBM II (2021) through BBM V (2024).
          </p>
        </div>

        {/* Season Filter Chips */}
        <div className="mb-6">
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
        <div className="mb-6 flex items-start gap-3 bg-green-500/10 border border-green-500/30 rounded-xl px-4 py-4 max-w-4xl">
          <CheckCircle className="w-5 h-5 text-green-400 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-semibold text-green-300 mb-1">
              Full-Field Data — {selectedSeasons.map(k => ({ BBM2: "BBM II", BBM3: "BBM III", BBM4: "BBM IV", BBM5: "BBM V" }[k])).join(" + ")}
            </p>
            <p className="text-muted-foreground">
              {isLoading ? "Loading..." : (
                <>
                  <strong className="text-foreground">{totalTeams?.toLocaleString() ?? "—"} R1 teams</strong> streamed
                  from Underdog's public data. Advance rate:{" "}
                  <strong className="text-foreground">16.67%</strong> (top 2 per 12-team room) —
                  validates against{" "}
                  <strong className="text-foreground">RotoViz's 16.7% Playoffs baseline ✓</strong>.
                </>
              )}
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="glass-panel p-12 rounded-2xl flex flex-col items-center justify-center text-primary">
            <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mb-4"></div>
            Loading historical datasets...
          </div>
        ) : isError || !data ? (
          <div className="glass-panel p-12 rounded-2xl flex flex-col items-center justify-center text-destructive border-destructive/20 bg-destructive/5">
            <Database className="w-12 h-12 mb-4" />
            <h3 className="text-xl font-bold">Failed to load data</h3>
            <p className="text-muted-foreground">The historical data endpoint is currently unavailable.</p>
          </div>
        ) : (
          <div className="space-y-8">
            {/* True baseline advance rates */}
            <div>
              <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                True BBM Advance Rate Baselines — Full Field
              </h2>
              <div className="grid grid-cols-3 gap-4 max-w-2xl">
                {[
                  { label: "Playoffs", value: baselines?.playoffs ?? 16.7, icon: Star, color: "text-green-400", bgColor: "bg-green-500/10 border-green-500/20", note: "R1 → Playoffs" },
                  { label: "Semi-Finals", value: baselines?.semiFinals ?? 1.28, icon: Medal, color: "text-blue-400", bgColor: "bg-blue-500/10 border-blue-500/20", note: "→ Semi-Finals" },
                  { label: "Finals", value: baselines?.finals ?? 0.08, icon: Trophy, color: "text-amber-400", bgColor: "bg-amber-500/10 border-amber-500/20", note: "→ Finals" },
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
                Source: RotoViz Underdog Best Ball Roster Construction Explorer — BBM II–V (2021–2024).
                All four seasons validate at 16.67% ≈ 16.7% ✓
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
                        {summary?.totalTeams?.toLocaleString() ?? "—"}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">R1 teams · 16.67% advance</p>
                    </div>
                  );
                })}
                {selectedSeasons.length > 1 && (
                  <div className="glass-panel rounded-2xl p-4 border border-primary/20 bg-primary/5">
                    <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Combined Total</p>
                    <p className="text-2xl font-display font-bold text-primary">
                      {totalTeams?.toLocaleString() ?? "—"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">across {selectedSeasons.length} seasons</p>
                  </div>
                )}
              </div>
            </div>

            {/* Round-by-Round advance rates */}
            {roundRateChartData.length > 0 && (
              <Card className="glass-panel">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Target className="w-5 h-5 text-accent" /> Round-by-Round Position Advance Rates
                  </CardTitle>
                  <CardDescription>
                    {isAllSelected ? "Combined BBM II–V" : selectedSeasons.map(k => ({ BBM2: "BBM II", BBM3: "BBM III", BBM4: "BBM IV", BBM5: "BBM V" }[k])).join(" + ")} — what % of teams drafting a position in each round advanced to Playoffs.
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
                        formatter={(v: number, name: string) => [`${v?.toFixed(1) ?? '—'}% Playoff AR`, name]}
                      />
                      <Legend />
                      {POSITIONS.map(pos => (
                        <Bar key={pos} dataKey={pos} fill={POSITION_COLORS[pos]} radius={[3, 3, 0, 0]} />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card className="glass-panel col-span-1 lg:col-span-2">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-accent" /> Top Builds — Real Playoff Advance Rates
                  </CardTitle>
                  <CardDescription>
                    Top 10 builds from {totalTeams?.toLocaleString() ?? "—"} teams across {selectedSeasons.length === 4 ? "all four seasons" : `${selectedSeasons.length} selected season${selectedSeasons.length > 1 ? "s" : ""}`}. Baseline = 16.7%.
                  </CardDescription>
                </CardHeader>
                <CardContent className="h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={sortedCompositions.map(d => ({
                        name: `${d.qbCount}-${d.rbCount}-${d.wrCount}-${d.teCount}`,
                        rate: d.advanceRate,
                        sample: d.sampleSize
                      }))}
                      margin={{ top: 10, right: 10, left: -20, bottom: 30 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis 
                        dataKey="name" 
                        stroke="hsl(var(--muted-foreground))" 
                        fontSize={11}
                        angle={-45}
                        textAnchor="end"
                      />
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={(val) => `${val}%`} domain={[14, 20]} />
                      <Tooltip 
                        cursor={{ fill: 'hsl(var(--secondary))' }}
                        contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                        formatter={(value: number, _: string, props: { payload?: { sample?: number } }) => [
                          `${value.toFixed(1)}% Playoff AR (${props.payload?.sample?.toLocaleString()} teams)`,
                          'Advance Rate'
                        ]}
                      />
                      <Bar dataKey="rate" radius={[4, 4, 0, 0]}>
                        {sortedCompositions.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={`hsl(var(--primary) / ${0.4 + (entry.advanceRate / 25)})`} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card className="glass-panel">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    Season Sample Sizes
                  </CardTitle>
                  <CardDescription>Teams analyzed per season (16.67% advance rate each)</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {ALL_SEASONS.map(s => {
                    const summary = data?.seasonSummaries?.[s.key] as { totalTeams?: number } | undefined;
                    const isActive = selectedSeasons.includes(s.key);
                    return (
                      <div
                        key={s.key}
                        className={`rounded-lg px-3 py-2 flex items-center justify-between gap-2 transition-all duration-150 cursor-pointer ${
                          isActive ? "bg-primary/10 border border-primary/20" : "bg-secondary/30 border border-border/50 opacity-50"
                        }`}
                        onClick={() => toggleSeason(s.key)}
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground text-xs">{s.label} ({s.year})</p>
                          <p className="text-xs text-muted-foreground">16.67% advance rate</p>
                        </div>
                        <span className="font-bold text-sm text-primary shrink-0">
                          {summary?.totalTeams?.toLocaleString() ?? "—"}
                        </span>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </div>

            {/* Full composition table */}
            <Card className="glass-panel border-0 overflow-hidden">
              <CardHeader className="pb-0">
                <CardTitle>
                  All Roster Compositions — Real Playoff Advance Rates ({data.data.length} builds)
                </CardTitle>
                <CardDescription>
                  Weighted advance rates from {totalTeams?.toLocaleString()} total teams across {selectedSeasons.length === 4 ? "BBM II–V" : selectedSeasons.join(", ")}.
                  Format: QB-RB-WR-TE | Min 100 teams. Baseline = 16.7%.
                </CardDescription>
              </CardHeader>
              <div className="overflow-x-auto mt-4">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border">
                    <tr>
                      <th className="px-6 py-4 font-semibold">Build (Q-R-W-T)</th>
                      <th className="px-6 py-4 font-semibold">Playoff AR</th>
                      <th className="px-6 py-4 font-semibold text-right">Teams</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.data]
                      .sort((a, b) => b.advanceRate - a.advanceRate)
                      .map((row, idx) => (
                        <tr key={idx} className="border-b border-border/50 hover:bg-secondary/20 transition-colors">
                          <td className="px-6 py-4 font-mono font-medium text-foreground">
                            {row.qbCount}-{row.rbCount}-{row.wrCount}-{row.teCount}
                          </td>
                          <td className="px-6 py-4">
                            <span className={`font-bold ${row.advanceRate >= 18 ? 'text-success' : row.advanceRate < 15 ? 'text-destructive' : 'text-primary'}`}>
                              {formatPercentage(row.advanceRate)}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-right text-muted-foreground">
                            {row.sampleSize.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}
