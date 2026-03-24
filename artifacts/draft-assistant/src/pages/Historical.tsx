import { Navbar } from "@/components/layout/Navbar";
import { useHistoricalDataRates } from "@/hooks/use-draft-api";
import { formatPercentage } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Database, AlertCircle, TrendingUp } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';

export function Historical() {
  const { data, isLoading, isError } = useHistoricalDataRates();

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
            Explore advance rates based on team construction logic from past Underdog Fantasy tournaments. This data powers the live assistant recommendations.
          </p>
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
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card className="glass-panel col-span-1 lg:col-span-2">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-accent" /> Top Builds (Advance Rate)
                  </CardTitle>
                  <CardDescription>Highest advancing roster constructions from {data.lastUpdated}</CardDescription>
                </CardHeader>
                <CardContent className="h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.data.slice(0, 10).map(d => ({
                        name: `${d.qbCount}-${d.rbCount}-${d.wrCount}-${d.teCount}`,
                        rate: d.advanceRate,
                        sample: d.sampleSize
                      }))}
                      margin={{ top: 10, right: 10, left: -20, bottom: 20 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis 
                        dataKey="name" 
                        stroke="hsl(var(--muted-foreground))" 
                        fontSize={12}
                        angle={-45}
                        textAnchor="end"
                      />
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={(val) => `${val}%`} />
                      <Tooltip 
                        cursor={{ fill: 'hsl(var(--secondary))' }}
                        contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                        formatter={(value: number) => [`${value}%`, 'Advance Rate']}
                      />
                      <Bar dataKey="rate" radius={[4, 4, 0, 0]}>
                        {
                          data.data.slice(0, 10).map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={`hsl(var(--primary) / ${0.5 + (entry.advanceRate/100)})`} />
                          ))
                        }
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card className="glass-panel">
                <CardHeader>
                  <CardTitle>Dataset Info</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="bg-secondary/50 p-4 rounded-xl">
                    <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Last Updated</p>
                    <p className="font-semibold text-foreground">{data.lastUpdated}</p>
                  </div>
                  <div className="bg-secondary/50 p-4 rounded-xl">
                    <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Configurations</p>
                    <p className="font-semibold text-foreground text-2xl">{data.data.length}</p>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Build format is listed as QB-RB-WR-TE. The baseline advance rate for a 12-person pod where 2 advance is ~16.7%. Rates significantly higher indicate a structural edge.
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card className="glass-panel border-0 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border">
                    <tr>
                      <th className="px-6 py-4 font-semibold">Build (Q-R-W-T)</th>
                      <th className="px-6 py-4 font-semibold">Advance Rate</th>
                      <th className="px-6 py-4 font-semibold text-right">Sample Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.data.map((row, idx) => (
                      <tr key={idx} className="border-b border-border/50 hover:bg-secondary/20 transition-colors">
                        <td className="px-6 py-4 font-mono font-medium text-foreground">
                          {row.qbCount}-{row.rbCount}-{row.wrCount}-{row.teCount}
                        </td>
                        <td className="px-6 py-4">
                          <span className={`font-bold ${row.advanceRate >= 20 ? 'text-success' : row.advanceRate < 15 ? 'text-destructive' : 'text-primary'}`}>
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
