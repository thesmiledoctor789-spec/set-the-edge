import { Navbar } from "@/components/layout/Navbar";
import { useHistoricalDataRates } from "@/hooks/use-draft-api";
import { formatPercentage } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Database, AlertCircle, TrendingUp, Target, Info } from "lucide-react";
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

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      
      <main className="flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
        <div className="mb-8">
          <h1 className="text-3xl font-display font-bold flex items-center gap-3">
            <Database className="w-8 h-8 text-primary" />
            Historical Best Ball Data
          </h1>
          <p className="text-muted-foreground mt-2 max-w-2xl">
            Real advance rate data from Underdog Best Ball Mania IV (2023) and BBM V (2024) — 15,680 teams, 980 draft rooms. This powers all live draft recommendations.
          </p>

          {data?.source && (
            <div className="mt-4 flex items-start gap-2 bg-primary/5 border border-primary/20 rounded-xl px-4 py-3 max-w-2xl">
              <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div className="text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{data.source}</span>
                {data.description && <span> — {data.description}</span>}
              </div>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="glass-panel p-12 rounded-2xl flex flex-col items-center justify-center text-primary">
            <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mb-4"></div>
            Loading massive datasets...
          </div>
        ) : isError || !data ? (
          <div className="glass-panel p-12 rounded-2xl flex flex-col items-center justify-center text-destructive border-destructive/20 bg-destructive/5">
            <AlertCircle className="w-12 h-12 mb-4" />
            <h3 className="text-xl font-bold">Failed to load data</h3>
            <p className="text-muted-foreground">The historical data endpoint is currently unavailable.</p>
          </div>
        ) : (
          <div className="space-y-8">
            {/* Summary stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: "Teams Analyzed", value: data.totalTeams?.toLocaleString() ?? "—", sub: "BBM IV + V semifinalists" },
                { label: "Avg Advance Rate", value: `${data.overallAdvanceRate ?? 25}%`, sub: "baseline for 12-team rooms" },
                { label: "Compositions", value: data.data.length, sub: "unique roster builds tracked" },
                { label: "Seasons", value: "BBM IV + V", sub: "2023 + 2024 combined" },
              ].map(stat => (
                <div key={stat.label} className="glass-panel rounded-2xl p-4">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">{stat.label}</p>
                  <p className="text-2xl font-display font-bold text-foreground">{stat.value}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{stat.sub}</p>
                </div>
              ))}
            </div>

            {/* Round-by-Round Position Rates */}
            {roundRateChartData.length > 0 && (
              <Card className="glass-panel">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Target className="w-5 h-5 text-accent" /> Round-by-Round Advance Rates by Position
                  </CardTitle>
                  <CardDescription>
                    BBM IV + V combined (15,680 teams): % advancing to next round, by position selected in each draft round.
                    WR rounds 1-6 and QB rounds 6-10 show the highest advance rates.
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
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={v => `${v}%`} domain={[0, 40]} />
                      <Tooltip
                        cursor={{ fill: 'hsl(var(--secondary))' }}
                        contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                        formatter={(v: number, name: string) => [`${v ?? '—'}%`, name]}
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
                    <TrendingUp className="w-5 h-5 text-accent" /> Top Builds by Advance Rate
                  </CardTitle>
                  <CardDescription>Highest-advancing QB-RB-WR-TE roster constructions from BBM IV real data</CardDescription>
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
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={(val) => `${val}%`} domain={[0, 45]} />
                      <Tooltip 
                        cursor={{ fill: 'hsl(var(--secondary))' }}
                        contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                        formatter={(value: number, _: string, props: { payload?: { sample?: number } }) => [
                          `${value}% (${props.payload?.sample?.toLocaleString()} teams)`,
                          'Advance Rate'
                        ]}
                      />
                      <Bar dataKey="rate" radius={[4, 4, 0, 0]}>
                        {sortedCompositions.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={`hsl(var(--primary) / ${0.4 + (entry.advanceRate / 100)})`} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card className="glass-panel">
                <CardHeader>
                  <CardTitle>Key BBM IV + V Findings</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {[
                    { label: "WR Round 1", value: "25.4%", note: "vs 24.6% RB-first (10,960 teams)" },
                    { label: "QB Rounds 6-10", value: "30.7%", note: "vs 20.3% rounds 1-5" },
                    { label: "TE Round 1", value: "8.9%", note: "strongly avoid early TE" },
                    { label: "RB Round 2", value: "32.0%", note: "peak round for RB picks" },
                    { label: "WR Round 6", value: "28.0%", note: "WR stays elite deep" },
                    { label: "QB3 RB6 WR6 TE3", value: "29.5%", note: "top composition (596 teams)" },
                  ].map(item => (
                    <div key={item.label} className="bg-secondary/50 rounded-lg px-3 py-2 flex items-center justify-between">
                      <div>
                        <p className="font-mono text-xs font-semibold text-foreground">{item.label}</p>
                        <p className="text-xs text-muted-foreground">{item.note}</p>
                      </div>
                      <span className={`font-bold text-lg ${parseFloat(item.value) >= 28 ? 'text-success' : parseFloat(item.value) < 15 ? 'text-destructive' : 'text-primary'}`}>
                        {item.value}
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>

            <Card className="glass-panel border-0 overflow-hidden">
              <CardHeader className="pb-0">
                <CardTitle>All Roster Compositions ({data.data.length} total)</CardTitle>
                <CardDescription>Full composition table from BBM IV + V (15,680 teams) — sorted by sample size. Format: QB-RB-WR-TE</CardDescription>
              </CardHeader>
              <div className="overflow-x-auto mt-4">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border">
                    <tr>
                      <th className="px-6 py-4 font-semibold">Build (Q-R-W-T)</th>
                      <th className="px-6 py-4 font-semibold">Advance Rate</th>
                      <th className="px-6 py-4 font-semibold text-right">Sample Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.data]
                      .sort((a, b) => b.sampleSize - a.sampleSize)
                      .map((row, idx) => (
                        <tr key={idx} className="border-b border-border/50 hover:bg-secondary/20 transition-colors">
                          <td className="px-6 py-4 font-mono font-medium text-foreground">
                            {row.qbCount}-{row.rbCount}-{row.wrCount}-{row.teCount}
                          </td>
                          <td className="px-6 py-4">
                            <span className={`font-bold ${row.advanceRate >= 28 ? 'text-success' : row.advanceRate < 20 ? 'text-destructive' : 'text-primary'}`}>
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
