import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { useHistoricalDataRates, useHallOfFame } from "@/hooks/use-draft-api";
import type { HallOfFameTeam } from "@/hooks/use-draft-api";
import { formatPercentage } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Database, CheckCircle, TrendingUp, Target, Trophy, Medal, Star,
  AlertTriangle, ChevronDown, ChevronUp, BarChart2,
} from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend } from 'recharts';
import { motion, AnimatePresence } from "framer-motion";

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
const POSITION_COLORS: Record<string, string> = {
  QB: "#8b5cf6",
  RB: "#22c55e",
  WR: "#60a5fa",
  TE: "#f97316",
};

const ALL_SEASONS = [
  { key: "BBM2", label: "BBM II", year: 2021, shortLabel: "2021" },
  { key: "BBM3", label: "BBM III", year: 2022, shortLabel: "2022" },
  { key: "BBM4", label: "BBM IV", year: 2023, shortLabel: "2023" },
  { key: "BBM5", label: "BBM V", year: 2024, shortLabel: "2024" },
] as const;

type PageTab = "stats" | "hof";

// ─── Hall of Fame Components ──────────────────────────────────────────────────

function posColor(pos: string) {
  switch (pos) {
    case "WR": return "bg-blue-500/20 text-blue-400 border-blue-500/30";
    case "RB": return "bg-green-500/20 text-green-400 border-green-500/30";
    case "QB": return "bg-violet-500/20 text-violet-400 border-violet-500/30";
    case "TE": return "bg-orange-500/20 text-orange-400 border-orange-500/30";
    default:   return "bg-secondary text-muted-foreground border-border";
  }
}

function ordinal(n: number): string {
  if (n === 1) return "1st";
  if (n === 2) return "2nd";
  if (n === 3) return "3rd";
  return `${n}th`;
}

function cleanSynopsis(text: string): string {
  return text
    .replace(/WR-dominant/g, "WR dominant")
    .replace(/WR-heavy/g, "WR heavy")
    .replace(/RB-dominant/g, "RB dominant")
    .replace(/RB-heavy/g, "RB heavy")
    .replace(/QB-heavy/g, "QB heavy")
    .replace(/TE-premium/g, "TE premium")
    .replace(/WR-WR/g, "WR then WR")
    .replace(/RB-RB/g, "RB then RB")
    .replace(/QB-QB/g, "QB then QB")
    .replace(/rounds (\d+)-(\d+)/g, "rounds $1 and $2")
    .replace(/round (\d+)-(\d+)/g, "rounds $1 and $2")
    .replace(/ — /g, "; ")
    .replace(/\brb floor\b/g, "RB floor")
    .replace(/\brb depth\b/g, "RB depth");
}

function DraftTimeline({ picks }: { picks: HallOfFameTeam["picks"] }) {
  const sorted = [...picks].sort((a, b) => a.round !== b.round ? a.round - b.round : a.nth - b.nth);

  const byRound: Record<number, typeof picks> = {};
  for (const pick of sorted) {
    if (!byRound[pick.round]) byRound[pick.round] = [];
    byRound[pick.round].push(pick);
  }
  const rounds = Object.keys(byRound).map(Number).sort((a, b) => a - b);

  return (
    <div className="space-y-2">
      {rounds.map(rd => (
        <div key={rd} className="flex items-start gap-3 min-w-0">
          <span className="text-[11px] text-muted-foreground/50 font-mono w-16 shrink-0 pt-1">Rd {rd}</span>
          <div className="flex flex-wrap gap-1.5">
            {byRound[rd].map((pick, i) => (
              <span key={i} className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${posColor(pick.pos)}`}>
                {ordinal(pick.nth)} {pick.pos}
              </span>
            ))}
          </div>
        </div>
      ))}
      <p className="text-[10px] text-muted-foreground/35 pt-1">
        Player names are not included in the public BBM dataset; only position and round data is available.
      </p>
    </div>
  );
}

function TeamCard({ team, index }: { team: HallOfFameTeam; index: number }) {
  const [expanded, setExpanded] = useState(false);

  const arColor = team.buildAdvanceRate !== null
    ? team.buildAdvanceRate >= 18 ? "text-success" : team.buildAdvanceRate < 15.5 ? "text-destructive" : "text-primary"
    : "text-muted-foreground";

  const synopsis = cleanSynopsis(team.synopsis);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.03 }}
      className={`glass-panel rounded-2xl border overflow-hidden ${
        team.isAtypical ? "border-yellow-500/20" : "border-border/40"
      }`}
    >
      {/* Header row */}
      <div className="px-5 py-4 flex items-start justify-between gap-4">
        <div className="flex items-start gap-4 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
            <span className="text-xs font-black text-primary">#{index + 1}</span>
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              {(["QB","RB","WR","TE"] as const).map(pos => (
                <span key={pos} className={`text-xs font-bold px-2 py-0.5 rounded-md border ${posColor(pos)}`}>
                  {team[pos]}{pos}
                </span>
              ))}
              {team.isAtypical && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-yellow-500/10 text-yellow-400 border-yellow-500/30 flex items-center gap-1">
                  <AlertTriangle className="w-2.5 h-2.5" /> Atypical
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">{synopsis}</p>
          </div>
        </div>
        <div className="text-right shrink-0">
          {team.buildAdvanceRate !== null && (
            <>
              <p className={`text-lg font-display font-black ${arColor}`}>{team.buildAdvanceRate}%</p>
              <p className="text-[10px] text-muted-foreground/60">playoff rate</p>
            </>
          )}
        </div>
      </div>

      {/* Expand button */}
      <button
        onClick={() => setExpanded(v => !v)}
        className="w-full px-5 py-2.5 border-t border-border/30 flex items-center justify-between text-xs text-muted-foreground hover:text-foreground hover:bg-white/[0.02] transition-colors"
      >
        <span className="font-semibold">Draft order by round</span>
        {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="px-5 py-4 border-t border-border/20 space-y-3">
              <DraftTimeline picks={team.picks} />
              {team.recommendWarning && (
                <div className="rounded-xl bg-yellow-500/5 border border-yellow-500/20 px-3 py-2.5 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                  <p className="text-xs text-yellow-300/80 leading-relaxed">{cleanSynopsis(team.recommendWarning)}</p>
                </div>
              )}
              <p className="text-[10px] text-muted-foreground/40">
                {team.seasonLabel} ({team.year}); {team.draftSpeed} draft
                {team.buildTotalTeams ? `; build used by ${team.buildTotalTeams.toLocaleString()} teams historically` : ""}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function HallOfFameSection() {
  const [selectedSeason, setSelectedSeason] = useState("BBM5");
  const { data, isLoading, isError } = useHallOfFame(selectedSeason);

  return (
    <div className="space-y-6">
      {/* Intro */}
      <div className="glass-panel rounded-2xl px-5 py-4 border border-primary/10 flex items-start gap-3">
        <Trophy className="w-5 h-5 text-primary shrink-0 mt-0.5" />
        <div className="text-sm">
          <p className="font-semibold text-foreground mb-1">Finals-Reaching Teams: Build Profiles</p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            These are 20 representative teams from each season that made the BBM Finals (the top 0.08% of all teams).
            Each profile shows their build, draft strategy, and how they sequenced positions round by round.
            The public BBM dataset does not include player names; only position and round data is available.
            <span className="text-yellow-400 font-medium"> Teams marked "Atypical" used a below-average build; don't try to copy those.</span>
          </p>
        </div>
      </div>

      {/* Season selector */}
      <div>
        <p className="text-xs text-muted-foreground uppercase tracking-wider font-semibold mb-3">Select Season</p>
        <div className="flex flex-wrap gap-2">
          {ALL_SEASONS.map(s => (
            <button
              key={s.key}
              onClick={() => setSelectedSeason(s.key)}
              className={`px-4 py-2 rounded-full text-sm font-semibold border transition-all duration-150 ${
                selectedSeason === s.key
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-secondary/50 text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
              }`}
            >
              {s.label}
              <span className="ml-1.5 text-xs opacity-70">{s.shortLabel}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Team cards */}
      {isLoading ? (
        <div className="grid grid-cols-1 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="glass-panel rounded-2xl h-28 animate-pulse" />
          ))}
        </div>
      ) : isError || !data?.teams ? (
        <div className="glass-panel rounded-2xl p-10 flex flex-col items-center gap-3 text-center">
          <Trophy className="w-10 h-10 text-muted-foreground/30" />
          <p className="text-muted-foreground text-sm">Could not load finalist data.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.teams.map((team, i) => (
            <TeamCard key={team.id} team={team} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export function Historical() {
  const [selectedSeasons, setSelectedSeasons] = useState<string[]>(["BBM2", "BBM3", "BBM4", "BBM5"]);
  const [pageTab, setPageTab] = useState<PageTab>("stats");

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

      <main className="flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
        <div className="mb-6">
          <h1 className="text-3xl font-display font-bold flex items-center gap-3">
            <Database className="w-8 h-8 text-primary" />
            Historical Best Ball Data
          </h1>
          <p className="text-muted-foreground mt-2 max-w-2xl">
            Real playoff rates from 1.96M Underdog Best Ball Mania teams (BBM II 2021 through BBM V 2024).
          </p>
        </div>

        {/* Page Tabs */}
        <div className="flex gap-1 p-1 bg-secondary/40 rounded-xl border border-border/40 max-w-sm mb-6">
          <button
            onClick={() => setPageTab("stats")}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg text-sm font-semibold transition-colors
              ${pageTab === "stats"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            <BarChart2 className="w-4 h-4" />
            Stats
          </button>
          <button
            onClick={() => setPageTab("hof")}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg text-sm font-semibold transition-colors
              ${pageTab === "hof"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground/70"}`}
          >
            <Trophy className="w-4 h-4" />
            Hall of Fame
          </button>
        </div>

        <AnimatePresence mode="wait">

          {/* ── Stats Tab ── */}
          {pageTab === "stats" && (
            <motion.div
              key="stats"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="space-y-8"
            >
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
                        <strong className="text-foreground">{totalTeams?.toLocaleString() ?? "—"} teams</strong> from
                        Underdog's BBM II–V public data. On average, <strong className="text-foreground">1 in 6 teams</strong> makes the playoffs (16.67%).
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
                  <h3 className="text-xl font-bold">Failed to load data</h3>
                  <p className="text-muted-foreground">The historical data endpoint is currently unavailable.</p>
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
                      Source: Underdog Best Ball Mania public data (BBM II–V, 2021–2024).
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
                            <p className="text-xs text-muted-foreground mt-0.5">teams · 1 in 6 advance</p>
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

                  {/* Round-by-Round chart */}
                  {roundRateChartData.length > 0 && (
                    <Card className="glass-panel">
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <Target className="w-5 h-5 text-accent" /> Playoff Rate by Position & Round
                        </CardTitle>
                        <CardDescription>
                          {isAllSelected ? "Combined BBM II–V" : selectedSeasons.map(k => ({ BBM2: "BBM II", BBM3: "BBM III", BBM4: "BBM IV", BBM5: "BBM V" }[k])).join(" + ")}. Shows what % of teams that picked each position in a given round made the playoffs.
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
                              formatter={(v: number, name: string) => [`${v?.toFixed(1) ?? '—'}% made playoffs`, name]}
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
                          <TrendingUp className="w-5 h-5 text-accent" /> Top Builds by Playoff Rate
                        </CardTitle>
                        <CardDescription>
                          Top 10 roster builds from {totalTeams?.toLocaleString() ?? "—"} teams across {selectedSeasons.length === 4 ? "all four seasons" : `${selectedSeasons.length} selected season${selectedSeasons.length > 1 ? "s" : ""}`}. Average is 16.7%.
                          Build format: QBs-RBs-WRs-TEs.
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
                                `${value.toFixed(1)}% made playoffs (${props.payload?.sample?.toLocaleString()} teams)`,
                                'Playoff Rate'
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
                        <CardDescription>Teams analyzed per season</CardDescription>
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
                                <p className="text-xs text-muted-foreground">1 in 6 advance</p>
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

                  {/* Full builds table */}
                  <Card className="glass-panel border-0 overflow-hidden">
                    <CardHeader className="pb-0">
                      <CardTitle>
                        All Roster Builds: Playoff Rates ({data.data.length} builds)
                      </CardTitle>
                      <CardDescription>
                        From {totalTeams?.toLocaleString()} total teams across {selectedSeasons.length === 4 ? "BBM II–V" : selectedSeasons.join(", ")}.
                        Format: QBs-RBs-WRs-TEs. Average playoff rate is 16.7%.
                      </CardDescription>
                    </CardHeader>
                    <div className="overflow-x-auto mt-4">
                      <table className="w-full text-sm text-left">
                        <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border">
                          <tr>
                            <th className="px-6 py-4 font-semibold">Build (QBs-RBs-WRs-TEs)</th>
                            <th className="px-6 py-4 font-semibold">Playoff Rate</th>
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
            </motion.div>
          )}

          {/* ── Hall of Fame Tab ── */}
          {pageTab === "hof" && (
            <motion.div
              key="hof"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
            >
              <HallOfFameSection />
            </motion.div>
          )}

        </AnimatePresence>
      </main>
    </div>
  );
}
