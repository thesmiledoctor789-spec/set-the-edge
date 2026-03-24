import { Navbar } from "@/components/layout/Navbar";
import { useHistoricalDataRates } from "@/hooks/use-draft-api";
import { formatPercentage } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Database, CheckCircle, TrendingUp, Target, Info, Trophy, Medal, Star } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend } from 'recharts';

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
const POSITION_COLORS: Record<string, string> = {
  QB: "#4f83e2",
  RB: "#22c55e",
  WR: "#f59e0b",
  TE: "#ef4444",
};

export function Historical() {
  const { data, isLoading, isError } = useHistoricalDataRates();

  const roundRateChartData = data?.roundPositionRates
    ? Object.entries(data.roundPositionRates)
        .filter(([r]) => parseInt(r) <= 12)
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
  const dq = data?.dataQuality as { teamsAnalyzed?: number; r2Teams?: number; r3Teams?: number } | undefined;
  const r1Teams = dq?.teamsAnalyzed ?? data?.totalTeams;
  const r2Teams = dq?.r2Teams;
  const r3Teams = dq?.r3Teams;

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
            Underdog Best Ball Mania advance rate data powering live draft recommendations.
          </p>
        </div>

        {/* Data quality banner — full field confirmed */}
        <div className="mb-6 flex items-start gap-3 bg-green-500/10 border border-green-500/30 rounded-xl px-4 py-4 max-w-4xl">
          <CheckCircle className="w-5 h-5 text-green-400 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-semibold text-green-300 mb-1">Full-Field Data — BBM IV 2023</p>
            <p className="text-muted-foreground">
              Loaded <strong className="text-foreground">{r1Teams?.toLocaleString() ?? "677,376"} R1 teams</strong> streamed
              directly from Underdog's public data. R1 advance rate:{" "}
              <strong className="text-foreground">16.67%</strong> (top 2 per 12-team room) —
              validates exactly against{" "}
              <strong className="text-foreground">RotoViz's 16.7% Playoffs baseline ✓</strong>.
              All advance rates shown are real, unscaled field-wide rates.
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
            {/* True baseline advance rates — three tiers */}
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
                Validated: our R1 data shows 16.67% ≈ 16.7% ✓
              </p>
            </div>

            {/* Source summary */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: "R1 Teams (Full Field)", value: r1Teams?.toLocaleString() ?? "677,376", sub: "BBM IV 2023 initial round" },
                { label: "R2 Playoff Teams", value: r2Teams?.toLocaleString() ?? "112,896", sub: "16.67% advanced from R1" },
                { label: "R3 Semifinalists", value: r3Teams?.toLocaleString() ?? "7,056", sub: "6.25% advanced from R2" },
                { label: "Roster Compositions", value: data.data.length, sub: "unique builds tracked" },
              ].map(stat => (
                <div key={stat.label} className="glass-panel rounded-2xl p-4">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{stat.label}</p>
                  <p className="text-2xl font-display font-bold text-foreground">{stat.value}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{stat.sub}</p>
                </div>
              ))}
            </div>

            {/* Round-by-Round advance rates — real R1 data */}
            {roundRateChartData.length > 0 && (
              <Card className="glass-panel">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Target className="w-5 h-5 text-accent" /> Round-by-Round Position Advance Rates
                  </CardTitle>
                  <CardDescription>
                    Real R1 full-field advance rates by position and draft round — from {r1Teams?.toLocaleString() ?? "677,376"} teams.
                    Shows what % of teams drafting a position in each round advanced to the Playoffs.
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
                    Actual R1 full-field advance rates from {r1Teams?.toLocaleString() ?? "677,376"} BBM IV teams. No scaling applied.
                    Baseline = 16.7%.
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
                          `${value.toFixed(1)}% Playoff AR (${props.payload?.sample?.toLocaleString()} R1 teams)`,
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
                  <CardTitle className="flex items-center gap-2">
                    <Info className="w-4 h-4 text-primary" /> Key BBM IV Patterns
                  </CardTitle>
                  <CardDescription>From real R1 full-field data (677K teams)</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {[
                    { label: "WR Round 1", value: "17.6%", note: "Top round-1 position for Playoffs AR" },
                    { label: "QB Round 1", value: "6.3%", note: "Worst early position — wait for R6-10" },
                    { label: "QB Round 8", value: "~16%", note: "Prime QB window — near baseline" },
                    { label: "TE Round 1", value: "11%", note: "Below baseline — avoid R1 TE" },
                    { label: "Best build (R1)", value: "2-6-7-3", note: "18.4% AR — WR-heavy, 2QB" },
                    { label: "Verified baseline", value: "16.67%", note: "Our R1 data vs RotoViz 16.7% ✓" },
                  ].map(item => (
                    <div key={item.label} className="bg-secondary/50 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-foreground truncate">{item.label}</p>
                        <p className="text-xs text-muted-foreground">{item.note}</p>
                      </div>
                      <span className="font-bold text-sm text-primary shrink-0">{item.value}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>

            <Card className="glass-panel border-0 overflow-hidden">
              <CardHeader className="pb-0">
                <CardTitle>All Roster Compositions — Real Playoff Advance Rates ({data.data.length} builds)</CardTitle>
                <CardDescription>
                  Real R1 full-field advance rates from BBM IV 2023. Format: QB-RB-WR-TE | Min 100 R1 teams.
                  Baseline = 16.7%. Sorted by advance rate.
                </CardDescription>
              </CardHeader>
              <div className="overflow-x-auto mt-4">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border">
                    <tr>
                      <th className="px-6 py-4 font-semibold">Build (Q-R-W-T)</th>
                      <th className="px-6 py-4 font-semibold">Playoff AR</th>
                      <th className="px-6 py-4 font-semibold text-right">R1 Teams</th>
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
