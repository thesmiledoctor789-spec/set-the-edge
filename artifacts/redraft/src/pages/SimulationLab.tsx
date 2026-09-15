import { useMemo, useState } from "react";
import { FlaskConical, Download, Loader2 } from "lucide-react";
import { BrandHeader, BrandIdentity } from "@workspace/brand";
import { BetaBadge } from "@workspace/access";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import {
  League,
  defaultLeague,
  leagueFormSchema,
  leagueSizes,
} from "@/lib/league";
import { ADP_PROVIDERS, getProvider } from "@/lib/simlab/adpProviders";
import {
  StudyResult,
  runSimulationStudy,
} from "@/lib/simlab/simulationAnalyticsService";
import {
  PlayerAnalyticsRow,
  buildPlayerAnalytics,
} from "@/lib/simlab/playerAnalyticsService";
import {
  MarketComparisonRow,
  buildMarketComparison,
  findOutliers,
} from "@/lib/simlab/marketComparisonService";
import {
  POSITIONS,
  buildPositionAnalytics,
  buildRosterConstruction,
} from "@/lib/simlab/positionAnalyticsService";
import {
  EngineDiagnostics,
  buildEngineDiagnostics,
} from "@/lib/simlab/engineDiagnosticsService";
import { toCsv, downloadCsv } from "@/lib/simlab/csvExport";
import { SIMULATION_ENGINE_VERSION } from "@/lib/simulation/simulationEngine";
import { MARKET_BEHAVIOR_ENGINE_VERSION } from "@/lib/simulation/marketBehaviorEngine";

const SCORING_OPTIONS = ["Standard", "Half PPR", "Full PPR"] as const;
const POSITION_COLORS: Record<string, string> = {
  QB: "#e11d48",
  RB: "#059669",
  WR: "#2563eb",
  TE: "#d97706",
};
const SEVERITY_CLASSES: Record<string, string> = {
  green: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  yellow: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400",
  orange: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  red: "bg-red-500/15 text-red-600 dark:text-red-400",
};

function fmt(n: number | null | undefined, digits = 1): string {
  return n === null || n === undefined ? "—" : n.toFixed(digits);
}

interface Analytics {
  study: StudyResult;
  playerRows: PlayerAnalyticsRow[];
  marketRows: MarketComparisonRow[];
  position: ReturnType<typeof buildPositionAnalytics>;
  roster: ReturnType<typeof buildRosterConstruction>;
  diagnostics: EngineDiagnostics;
}

export default function SimulationLab() {
  // Controls
  const [simulations, setSimulations] = useState("1000");
  const [leagueSize, setLeagueSize] = useState("12");
  const [scoring, setScoring] =
    useState<(typeof SCORING_OPTIONS)[number]>("Half PPR");
  const [seedInput, setSeedInput] = useState("");
  const [draftPosition, setDraftPosition] = useState("1");
  const [providerId, setProviderId] = useState("draftiqu-mock");

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sizeNum = Math.max(8, Math.min(16, parseInt(leagueSize, 10) || 12));

  const handleRun = async () => {
    setError(null);
    const simCount = Math.max(1, Math.min(5000, parseInt(simulations, 10) || 1000));
    const league: League = leagueFormSchema.parse({
      ...defaultLeague,
      name: "Simulation Lab Study",
      size: sizeNum,
      scoring,
    });
    const provider = getProvider(providerId);
    const pool = provider.getPlayerPool();
    if (pool.length === 0) {
      setError(`${provider.label} has no player pool yet.`);
      return;
    }
    const seed = seedInput.trim() === "" ? undefined : Number(seedInput);
    setRunning(true);
    setProgress(0);
    try {
      const study = await runSimulationStudy({
        league,
        pool,
        simulations: simCount,
        seed,
        userDraftSlot: Math.max(1, Math.min(sizeNum, parseInt(draftPosition, 10) || 1)),
        onProgress: (done, total) => setProgress(Math.round((done / total) * 100)),
      });
      const playerRows = buildPlayerAnalytics(study);
      setAnalytics({
        study,
        playerRows,
        marketRows: buildMarketComparison(playerRows),
        position: buildPositionAnalytics(study),
        roster: buildRosterConstruction(study),
        diagnostics: buildEngineDiagnostics(study.records),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <BrandHeader variant="tool" innerClassName="mx-auto max-w-7xl">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <BrandIdentity variant="tool" wordmark="responsive" badge={<BetaBadge />} />
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-muted-foreground">
            <FlaskConical className="h-4 w-4" />
            <span className="truncate text-sm font-semibold">
              Simulation Validation Lab
            </span>
            <Badge variant="outline">Developer Tool</Badge>
          </div>
        </div>
      </BrandHeader>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Study Controls</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
              <div className="space-y-1.5">
                <Label htmlFor="lab-sims">Simulations</Label>
                <Input
                  id="lab-sims"
                  data-testid="input-simulations"
                  value={simulations}
                  onChange={(e) => setSimulations(e.target.value)}
                  inputMode="numeric"
                />
              </div>
              <div className="space-y-1.5">
                <Label>League Size</Label>
                <Select value={leagueSize} onValueChange={setLeagueSize}>
                  <SelectTrigger data-testid="select-league-size">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {leagueSizes.map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n} teams
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Scoring</Label>
                <Select
                  value={scoring}
                  onValueChange={(v) =>
                    setScoring(v as (typeof SCORING_OPTIONS)[number])
                  }
                >
                  <SelectTrigger data-testid="select-scoring">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCORING_OPTIONS.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lab-seed">Random Seed (optional)</Label>
                <Input
                  id="lab-seed"
                  data-testid="input-seed"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  placeholder="Random"
                  inputMode="numeric"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Draft Position</Label>
                <Select value={draftPosition} onValueChange={setDraftPosition}>
                  <SelectTrigger data-testid="select-draft-position">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: sizeNum }, (_, i) => i + 1).map(
                      (n) => (
                        <SelectItem key={n} value={String(n)}>
                          Pick {n}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>ADP Source</Label>
                <Select value={providerId} onValueChange={setProviderId}>
                  <SelectTrigger data-testid="select-adp-source">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ADP_PROVIDERS.map((p) => (
                      <SelectItem
                        key={p.id}
                        value={p.id}
                        disabled={!p.available}
                      >
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <Button
                onClick={handleRun}
                disabled={running}
                data-testid="run-simulation-study"
              >
                {running ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Running… {progress}%
                  </>
                ) : (
                  "Run Simulation Study"
                )}
              </Button>
              {analytics && !running && (
                <span
                  className="text-sm text-muted-foreground"
                  data-testid="study-summary"
                >
                  {analytics.study.simulations.toLocaleString()} drafts ·{" "}
                  {analytics.study.leagueSize} teams ·{" "}
                  {analytics.study.totalRounds} rounds · seed{" "}
                  {analytics.study.seed}
                </span>
              )}
              {error && (
                <span className="text-sm text-destructive">{error}</span>
              )}
            </div>
          </CardContent>
        </Card>

        {analytics && (
          <Tabs defaultValue="players">
            <TabsList className="flex-wrap">
              <TabsTrigger value="players" data-testid="tab-players">
                Player Analytics
              </TabsTrigger>
              <TabsTrigger value="market" data-testid="tab-market">
                Sim vs Market
              </TabsTrigger>
              <TabsTrigger value="positions" data-testid="tab-positions">
                Positions
              </TabsTrigger>
              <TabsTrigger value="rosters" data-testid="tab-rosters">
                Roster Construction
              </TabsTrigger>
              <TabsTrigger value="outliers" data-testid="tab-outliers">
                Outliers
              </TabsTrigger>
              <TabsTrigger value="charts" data-testid="tab-charts">
                Charts
              </TabsTrigger>
              <TabsTrigger value="diagnostics" data-testid="tab-diagnostics">
                Engine Diagnostics
              </TabsTrigger>
            </TabsList>
            <TabsContent value="players">
              <PlayerAnalyticsTable analytics={analytics} />
            </TabsContent>
            <TabsContent value="market">
              <MarketComparisonTable analytics={analytics} />
            </TabsContent>
            <TabsContent value="positions">
              <PositionAnalyticsView analytics={analytics} />
            </TabsContent>
            <TabsContent value="rosters">
              <RosterConstructionView analytics={analytics} />
            </TabsContent>
            <TabsContent value="outliers">
              <OutliersView analytics={analytics} />
            </TabsContent>
            <TabsContent value="charts">
              <ChartsView analytics={analytics} />
            </TabsContent>
            <TabsContent value="diagnostics">
              <EngineDiagnosticsView analytics={analytics} />
            </TabsContent>
          </Tabs>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- Players

type PlayerSortKey =
  | "adp"
  | "avgPick"
  | "medianPick"
  | "earliestPick"
  | "latestPick"
  | "stdDev"
  | "timesDrafted";

function PlayerAnalyticsTable({ analytics }: { analytics: Analytics }) {
  const [sortKey, setSortKey] = useState<PlayerSortKey>("avgPick");
  const [asc, setAsc] = useState(true);
  const { playerRows, study } = analytics;

  const sorted = useMemo(() => {
    const rows = playerRows.filter((r) => r.timesDrafted > 0);
    rows.sort((a, b) => {
      const av = a[sortKey] ?? Infinity;
      const bv = b[sortKey] ?? Infinity;
      return asc ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });
    return rows;
  }, [playerRows, sortKey, asc]);

  const toggle = (key: PlayerSortKey) => {
    if (key === sortKey) setAsc(!asc);
    else {
      setSortKey(key);
      setAsc(true);
    }
  };

  const roundHeaders = Array.from(
    { length: study.totalRounds },
    (_, i) => `By R${i + 1}`,
  );

  const exportCsv = () => {
    downloadCsv(
      "player-analytics.csv",
      toCsv(
        [
          "Player",
          "Position",
          "ADP",
          "Times Drafted",
          "Avg Pick",
          "Median Pick",
          "Earliest",
          "Latest",
          "Std Dev",
          ...roundHeaders.map((h) => `${h} %`),
        ],
        sorted.map((r) => [
          r.name,
          r.position,
          r.adp,
          r.timesDrafted,
          fmt(r.avgPick, 2),
          fmt(r.medianPick, 1),
          r.earliestPick,
          r.latestPick,
          fmt(r.stdDev, 2),
          ...r.draftedByRoundPct.map((p) => p.toFixed(1)),
        ]),
      ),
    );
  };

  const header = (label: string, key: PlayerSortKey) => (
    <TableHead
      className="cursor-pointer select-none whitespace-nowrap"
      onClick={() => toggle(key)}
      data-testid={`player-sort-${key}`}
    >
      {label}
      {sortKey === key ? (asc ? " ↑" : " ↓") : ""}
    </TableHead>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">Player Analytics</CardTitle>
        <ExportButton onClick={exportCsv} testid="export-players" />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table data-testid="player-analytics-table">
          <TableHeader>
            <TableRow>
              <TableHead>Player</TableHead>
              <TableHead>Pos</TableHead>
              {header("ADP", "adp")}
              {header("Avg", "avgPick")}
              {header("Median", "medianPick")}
              {header("Earliest", "earliestPick")}
              {header("Latest", "latestPick")}
              {header("Std Dev", "stdDev")}
              {header("Drafted", "timesDrafted")}
              {roundHeaders.map((h) => (
                <TableHead key={h} className="whitespace-nowrap text-xs">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((r) => (
              <TableRow key={r.playerId}>
                <TableCell className="whitespace-nowrap font-medium">
                  {r.name}
                </TableCell>
                <TableCell>{r.position}</TableCell>
                <TableCell>{r.adp}</TableCell>
                <TableCell>{fmt(r.avgPick)}</TableCell>
                <TableCell>{fmt(r.medianPick)}</TableCell>
                <TableCell>{r.earliestPick ?? "—"}</TableCell>
                <TableCell>{r.latestPick ?? "—"}</TableCell>
                <TableCell>{fmt(r.stdDev, 2)}</TableCell>
                <TableCell>{r.timesDrafted}</TableCell>
                {r.draftedByRoundPct.map((p, i) => (
                  <TableCell
                    key={i}
                    className="text-xs tabular-nums text-muted-foreground"
                  >
                    {p >= 99.95 ? "100" : p.toFixed(0)}%
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- Market

type MarketSort = "absDiff" | "overdrafted" | "underdrafted" | "adp";

function MarketComparisonTable({ analytics }: { analytics: Analytics }) {
  const [sort, setSort] = useState<MarketSort>("absDiff");
  const rows = useMemo(() => {
    const drafted = analytics.marketRows.filter((r) => r.avgSimPick !== null);
    switch (sort) {
      case "absDiff":
        return drafted.sort((a, b) => (b.absDiff ?? 0) - (a.absDiff ?? 0));
      case "overdrafted":
        // Drafted earlier than market: diff most negative first.
        return drafted.sort((a, b) => (a.diff ?? 0) - (b.diff ?? 0));
      case "underdrafted":
        return drafted.sort((a, b) => (b.diff ?? 0) - (a.diff ?? 0));
      case "adp":
        return drafted.sort((a, b) => a.adp - b.adp);
    }
  }, [analytics.marketRows, sort]);

  const exportCsv = () => {
    downloadCsv(
      "simulation-vs-market.csv",
      toCsv(
        ["Player", "Position", "Market ADP", "Avg Sim Pick", "Diff", "Abs Diff", "Severity"],
        rows.map((r) => [
          r.name,
          r.position,
          r.adp,
          fmt(r.avgSimPick, 2),
          fmt(r.diff, 2),
          fmt(r.absDiff, 2),
          r.severity,
        ]),
      ),
    );
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle className="text-base">Simulation vs Market</CardTitle>
        <div className="flex items-center gap-2">
          <Select value={sort} onValueChange={(v) => setSort(v as MarketSort)}>
            <SelectTrigger className="w-56" data-testid="select-market-sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="absDiff">Largest Difference</SelectItem>
              <SelectItem value="overdrafted">Most Overdrafted</SelectItem>
              <SelectItem value="underdrafted">Most Underdrafted</SelectItem>
              <SelectItem value="adp">Market ADP</SelectItem>
            </SelectContent>
          </Select>
          <ExportButton onClick={exportCsv} testid="export-market" />
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table data-testid="market-comparison-table">
          <TableHeader>
            <TableRow>
              <TableHead>Player</TableHead>
              <TableHead>Pos</TableHead>
              <TableHead>Market ADP</TableHead>
              <TableHead>Avg Sim Pick</TableHead>
              <TableHead>Diff</TableHead>
              <TableHead>Abs Diff</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.playerId}>
                <TableCell className="whitespace-nowrap font-medium">
                  {r.name}
                </TableCell>
                <TableCell>{r.position}</TableCell>
                <TableCell>{r.adp}</TableCell>
                <TableCell>{fmt(r.avgSimPick)}</TableCell>
                <TableCell>
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs font-medium tabular-nums ${r.severity ? SEVERITY_CLASSES[r.severity] : ""}`}
                  >
                    {r.diff !== null && r.diff > 0 ? "+" : ""}
                    {fmt(r.diff)}
                  </span>
                </TableCell>
                <TableCell>{fmt(r.absDiff)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- Positions

function PositionAnalyticsView({ analytics }: { analytics: Analytics }) {
  const p = analytics.position;
  const stats: Array<[string, string]> = [
    ["Avg QB1 draft position", fmt(p.avgQb1Pick)],
    ["Avg TE1 draft position", fmt(p.avgTe1Pick)],
    ["Avg RBs drafted by Round 3", fmt(p.avgRbsByRound3)],
    ["Avg WRs drafted by Round 3", fmt(p.avgWrsByRound3)],
    ["Avg QBs drafted by Round 6", fmt(p.avgQbsByRound6)],
    ["Avg TEs drafted by Round 6", fmt(p.avgTesByRound6)],
  ];

  const exportCsv = () => {
    downloadCsv(
      "position-analytics.csv",
      toCsv(
        ["Metric", "Value"],
        stats.map(([k, v]) => [k, v]),
      ) +
        "\n\n" +
        toCsv(
          ["Round", ...POSITIONS],
          p.distributionByRound.map((d, i) => [
            i + 1,
            ...POSITIONS.map((pos) => d[pos].toFixed(2)),
          ]),
        ),
    );
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">Position Analytics</CardTitle>
        <ExportButton onClick={exportCsv} testid="export-positions" />
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="text-xl font-semibold tabular-nums">{value}</div>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto">
          <Table data-testid="position-distribution-table">
            <TableHeader>
              <TableRow>
                <TableHead>Round</TableHead>
                {POSITIONS.map((pos) => (
                  <TableHead key={pos}>Avg {pos}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.distributionByRound.map((d, i) => (
                <TableRow key={i}>
                  <TableCell className="font-medium">R{i + 1}</TableCell>
                  {POSITIONS.map((pos) => (
                    <TableCell key={pos} className="tabular-nums">
                      {d[pos].toFixed(2)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- Rosters

function RosterConstructionView({ analytics }: { analytics: Analytics }) {
  const slots = ["QB", "RB", "WR", "TE", "FLEX", "Bench"] as const;
  const exportCsv = () => {
    downloadCsv(
      "roster-construction.csv",
      toCsv(
        ["Checkpoint", ...slots],
        analytics.roster.map((cp) => [
          cp.label,
          ...slots.map((s) => cp.avg[s].toFixed(2)),
        ]),
      ),
    );
  };
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">
          Average Roster Construction (per team)
        </CardTitle>
        <ExportButton onClick={exportCsv} testid="export-rosters" />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table data-testid="roster-construction-table">
          <TableHeader>
            <TableRow>
              <TableHead>Checkpoint</TableHead>
              {slots.map((s) => (
                <TableHead key={s}>{s}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {analytics.roster.map((cp) => (
              <TableRow key={cp.label}>
                <TableCell className="font-medium">{cp.label}</TableCell>
                {slots.map((s) => (
                  <TableCell key={s} className="tabular-nums">
                    {cp.avg[s].toFixed(2)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-3 text-xs text-muted-foreground">
          QB/RB/WR/TE are average players drafted at the position. FLEX =
          players beyond dedicated slots that fit flex/superflex capacity;
          Bench = remainder.
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- Outliers

function OutliersView({ analytics }: { analytics: Analytics }) {
  const [threshold, setThreshold] = useState("5");
  const rows = useMemo(
    () => findOutliers(analytics.marketRows, Number(threshold)),
    [analytics.marketRows, threshold],
  );
  const exportCsv = () => {
    downloadCsv(
      `outliers-gt-${threshold}.csv`,
      toCsv(
        ["Player", "Position", "Market ADP", "Avg Sim Pick", "Diff", "Abs Diff"],
        rows.map((r) => [
          r.name,
          r.position,
          r.adp,
          fmt(r.avgSimPick, 2),
          fmt(r.diff, 2),
          fmt(r.absDiff, 2),
        ]),
      ),
    );
  };
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle className="text-base">
          Outliers: engine vs market divergence
        </CardTitle>
        <div className="flex items-center gap-2">
          <Select value={threshold} onValueChange={setThreshold}>
            <SelectTrigger className="w-48" data-testid="select-outlier-threshold">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="3">Difference &gt; 3 picks</SelectItem>
              <SelectItem value="5">Difference &gt; 5 picks</SelectItem>
              <SelectItem value="10">Difference &gt; 10 picks</SelectItem>
            </SelectContent>
          </Select>
          <ExportButton onClick={exportCsv} testid="export-outliers" />
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {rows.length === 0 ? (
          <p
            className="py-6 text-center text-sm text-muted-foreground"
            data-testid="no-outliers"
          >
            No players diverge from market ADP by more than {threshold} picks.
          </p>
        ) : (
          <Table data-testid="outliers-table">
            <TableHeader>
              <TableRow>
                <TableHead>Player</TableHead>
                <TableHead>Pos</TableHead>
                <TableHead>Market ADP</TableHead>
                <TableHead>Avg Sim Pick</TableHead>
                <TableHead>Diff</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.playerId}>
                  <TableCell className="whitespace-nowrap font-medium">
                    {r.name}
                  </TableCell>
                  <TableCell>{r.position}</TableCell>
                  <TableCell>{r.adp}</TableCell>
                  <TableCell>{fmt(r.avgSimPick)}</TableCell>
                  <TableCell>
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs font-medium tabular-nums ${r.severity ? SEVERITY_CLASSES[r.severity] : ""}`}
                    >
                      {r.diff !== null && r.diff > 0 ? "+" : ""}
                      {fmt(r.diff)}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- Charts

function ChartsView({ analytics }: { analytics: Analytics }) {
  const { position, roster, playerRows, study } = analytics;
  const draftedPlayers = useMemo(
    () =>
      playerRows
        .filter((r) => r.timesDrafted > 0)
        .sort((a, b) => a.adp - b.adp),
    [playerRows],
  );
  const [selectedPlayerId, setSelectedPlayerId] = useState(
    draftedPlayers[0]?.playerId ?? "",
  );

  const distData = position.distributionByRound.map((d, i) => ({
    round: `R${i + 1}`,
    ...d,
  }));

  const timingData = useMemo(() => {
    let qbCum = 0;
    let teCum = 0;
    return position.distributionByRound.map((d, i) => {
      qbCum += d.QB;
      teCum += d.TE;
      return { round: `R${i + 1}`, QB: qbCum, TE: teCum };
    });
  }, [position]);

  const rosterData = roster.map((cp) => ({ checkpoint: cp.label, ...cp.avg }));

  const selectedPlayer = draftedPlayers.find(
    (p) => p.playerId === selectedPlayerId,
  );
  const playerDist = useMemo(() => {
    if (!selectedPlayer) return [];
    const counts = new Map<number, number>();
    for (const pick of selectedPlayer.picks) {
      counts.set(pick, (counts.get(pick) ?? 0) + 1);
    }
    const min = selectedPlayer.earliestPick ?? 0;
    const max = selectedPlayer.latestPick ?? 0;
    const data: Array<{ pick: number; count: number }> = [];
    for (let p = min; p <= max; p++) {
      data.push({ pick: p, count: counts.get(p) ?? 0 });
    }
    return data;
  }, [selectedPlayer]);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Position drafted by round</CardTitle>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={distData}>
              <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
              <XAxis dataKey="round" fontSize={11} />
              <YAxis fontSize={11} />
              <RechartsTooltip />
              <Legend />
              {POSITIONS.map((pos) => (
                <Bar
                  key={pos}
                  dataKey={pos}
                  stackId="a"
                  fill={POSITION_COLORS[pos]}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            QB &amp; TE timing (cumulative drafted)
          </CardTitle>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={timingData}>
              <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
              <XAxis dataKey="round" fontSize={11} />
              <YAxis fontSize={11} />
              <RechartsTooltip />
              <Legend />
              <Line dataKey="QB" stroke={POSITION_COLORS.QB} dot={false} />
              <Line dataKey="TE" stroke={POSITION_COLORS.TE} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Roster construction by checkpoint
          </CardTitle>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rosterData}>
              <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
              <XAxis dataKey="checkpoint" fontSize={11} />
              <YAxis fontSize={11} />
              <RechartsTooltip />
              <Legend />
              {(["QB", "RB", "WR", "TE"] as const).map((pos) => (
                <Bar key={pos} dataKey={pos} fill={POSITION_COLORS[pos]} />
              ))}
              <Bar dataKey="FLEX" fill="#7c3aed" />
              <Bar dataKey="Bench" fill="#64748b" />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <CardTitle className="text-base">
            Pick distribution: {selectedPlayer?.name ?? "select a player"}
          </CardTitle>
          <Select value={selectedPlayerId} onValueChange={setSelectedPlayerId}>
            <SelectTrigger className="w-56" data-testid="select-dist-player">
              <SelectValue placeholder="Select player" />
            </SelectTrigger>
            <SelectContent>
              {draftedPlayers.slice(0, 100).map((p) => (
                <SelectItem key={p.playerId} value={p.playerId}>
                  {p.name} ({p.position})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={playerDist}>
              <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
              <XAxis dataKey="pick" fontSize={11} />
              <YAxis fontSize={11} />
              <RechartsTooltip
                labelFormatter={(l) =>
                  `Overall pick ${l} of ${study.leagueSize * study.totalRounds}`
                }
              />
              <Bar dataKey="count" fill="#2563eb" />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
}

function ExportButton({
  onClick,
  testid,
}: {
  onClick: () => void;
  testid: string;
}) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} data-testid={testid}>
      <Download className="mr-2 h-4 w-4" />
      Export CSV
    </Button>
  );
}

// ---------------------------------------------------------- Engine Diagnostics

function EngineDiagnosticsView({ analytics }: { analytics: Analytics }) {
  const { diagnostics } = analytics;

  const exportCsv = () => {
    downloadCsv(
      "engine-diagnostics.csv",
      toCsv(
        ["Component", "Avg Score", "Weight", "Avg Contribution", "Contribution %"],
        diagnostics.components.map((c) => [
          c.label,
          c.avgScore.toFixed(4),
          c.weight.toFixed(4),
          c.avgContribution.toFixed(4),
          c.contributionPct.toFixed(1),
        ]),
      ),
    );
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">
            Engine Diagnostics: average component contribution
          </CardTitle>
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              SimulationEngine v{SIMULATION_ENGINE_VERSION} ·
              MarketBehaviorEngine v{MARKET_BEHAVIOR_ENGINE_VERSION}
            </span>
            <Button variant="outline" size="sm" onClick={exportCsv} data-testid="export-diagnostics">
              <Download className="mr-1 h-3.5 w-3.5" /> CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Averages across {diagnostics.picks.toLocaleString()} simulated
            picks. Avg Total Market Score:{" "}
            <span className="font-mono font-semibold text-foreground">
              {diagnostics.avgTotalScore.toFixed(3)}
            </span>
            . Component scores are normalized 0–1; contribution = score ×
            weight. Weights come from the MarketBehaviorEngine default config
            (v1.0 is calibrated to preserve SimulationEngine v1 behavior:
            ADP and Balance carry the selection weight, the rest are
            diagnostic-only until tuned).
          </p>
          <Table data-testid="diagnostics-table">
            <TableHeader>
              <TableRow>
                <TableHead>Component</TableHead>
                <TableHead className="text-right">Avg Score</TableHead>
                <TableHead className="text-right">Weight</TableHead>
                <TableHead className="text-right">Avg Contribution</TableHead>
                <TableHead className="text-right">Contribution %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {diagnostics.components.map((c) => (
                <TableRow key={c.key} data-testid={`diag-${c.key}`}>
                  <TableCell className="font-semibold">{c.label}</TableCell>
                  <TableCell className="text-right font-mono">
                    {c.avgScore.toFixed(3)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {c.weight.toFixed(2)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {c.avgContribution.toFixed(3)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {c.contributionPct.toFixed(1)}%
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Average total market score by round
          </CardTitle>
        </CardHeader>
        <CardContent className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={diagnostics.avgTotalByRound}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="round" />
              <YAxis />
              <RechartsTooltip />
              <Line
                type="monotone"
                dataKey="avgTotal"
                name="Avg Total Score"
                stroke="#2563eb"
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
}
