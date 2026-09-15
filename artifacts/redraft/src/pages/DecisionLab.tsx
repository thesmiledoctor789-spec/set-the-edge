// Decision Lab — developer-only page for the DecisionEngine.
// Primary tool for tuning decision quality before any user-facing
// recommendations exist. Deliberately shows NO "best pick" highlight and
// no recommendation badges — evaluations only.
import { useMemo, useState } from "react";
import { Download, Loader2, Scale } from "lucide-react";
import { BrandHeader, BrandIdentity } from "@workspace/brand";
import { BetaBadge } from "@workspace/access";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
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
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from "recharts";
import { League, defaultLeague, leagueFormSchema, leagueSizes } from "@/lib/league";
import { ADP_PROVIDERS, getProvider } from "@/lib/simlab/adpProviders";
import { mulberry32 } from "@/lib/simlab/simulationAnalyticsService";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import { simulateNextPick } from "@/lib/simulation/simulationEngine";
import { forecastNextPick } from "@/lib/forecast/draftForecastEngine";
import type { Forecast } from "@/lib/forecast/forecastModels";
import type { Draft } from "@/lib/draft/models";
import {
  DECISION_ENGINE_VERSION,
  combineDecisions,
  computeDecisionInputs,
} from "@/lib/decision/decisionEngine";
import {
  DECISION_COMPONENT_LABELS,
  defaultDecisionConfig,
} from "@/lib/decision/decisionConfig";
import type { DecisionEvaluation, DecisionFactor } from "@/lib/decision/decisionModels";
import { buildDecisionDiagnostics } from "@/lib/decision/decisionDiagnostics";
import { toCsv, downloadCsv } from "@/lib/simlab/csvExport";

const SCORING_OPTIONS = ["Standard", "Half PPR", "Full PPR"] as const;
const TUNABLE_KEYS = ["value", "forecast", "rosterFit", "marketPressure"];

export default function DecisionLab() {
  const [simulations, setSimulations] = useState("500");
  const [leagueSize, setLeagueSize] = useState("12");
  const [scoring, setScoring] =
    useState<(typeof SCORING_OPTIONS)[number]>("Half PPR");
  const [draftSlot, setDraftSlot] = useState("5");
  const [userPickNumber, setUserPickNumber] = useState("3");
  const [seedInput, setSeedInput] = useState("");
  const [providerId, setProviderId] = useState("draftiqu-mock");

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<{
    draft: Draft;
    league: League;
    forecast: Forecast;
  } | null>(null);
  const [weights, setWeights] = useState<Record<string, number>>({
    ...defaultDecisionConfig.weights,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const sizeNum = Math.max(8, Math.min(16, parseInt(leagueSize, 10) || 12));
  const slotNum = Math.max(1, Math.min(sizeNum, parseInt(draftSlot, 10) || 1));

  // Engine outputs are gathered once per run; re-weighting is a pure
  // recombination of cached scores — no engine calls, no simulations.
  const inputs = useMemo(
    () =>
      state
        ? computeDecisionInputs(state.draft, state.league, state.forecast)
        : null,
    [state],
  );
  const evaluations = useMemo(
    () => (inputs ? combineDecisions(inputs, { weights }) : null),
    [inputs, weights],
  );
  const diagnostics = useMemo(
    () => (evaluations ? buildDecisionDiagnostics(evaluations) : null),
    [evaluations],
  );
  const selected =
    evaluations?.find((e) => e.playerId === selectedId) ?? null;

  const handleRun = async () => {
    setError(null);
    setSelectedId(null);
    try {
      const league: League = leagueFormSchema.parse({
        ...defaultLeague,
        name: "Decision Lab",
        size: sizeNum,
        scoring,
      });
      const provider = getProvider(providerId);
      const pool = provider.getPlayerPool();
      if (pool.length === 0) {
        setError(`${provider.label} has no player pool yet.`);
        return;
      }
      const seed =
        seedInput.trim() === ""
          ? Math.floor(Math.random() * 2 ** 31)
          : Number(seedInput);
      const targetUserPick = Math.max(1, parseInt(userPickNumber, 10) || 1);
      const rng = mulberry32((seed ^ 0x5f3759df) | 0);
      let draft = createDraft(league, pool, { userDraftSlot: slotNum });
      let reached = 0;
      while (!draft.draftComplete && draft.availablePlayers.length > 0) {
        const userTeam = draft.teams.find((t) => t.isUserTeam)!;
        if (draft.currentTeamOnClock === userTeam.id) {
          reached++;
          if (reached >= targetUserPick) break;
        }
        draft = draftPlayer(draft, simulateNextPick(draft, { rng }).playerId);
      }
      if (draft.draftComplete) {
        setError("Draft completed before reaching that user pick.");
        return;
      }
      setRunning(true);
      setProgress(0);
      const forecast = await forecastNextPick(
        draft,
        parseInt(simulations, 10) || 500,
        {
          seed,
          onProgress: (done, total) =>
            setProgress(Math.round((done / total) * 100)),
        },
      );
      setState({ draft, league, forecast });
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
            <Scale className="h-4 w-4" />
            <span className="truncate text-sm font-semibold">Decision Lab</span>
            <Badge variant="outline">Developer Tool</Badge>
            <span className="hidden text-xs xl:inline">
              DecisionEngine v{DECISION_ENGINE_VERSION}
            </span>
          </div>
        </div>
      </BrandHeader>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Evaluation Controls</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-7">
              <div className="space-y-1.5">
                <Label>Forecast Sims</Label>
                <Select value={simulations} onValueChange={setSimulations}>
                  <SelectTrigger data-testid="select-dl-sims">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[100, 500, 1000, 2500].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n.toLocaleString()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>League Size</Label>
                <Select value={leagueSize} onValueChange={setLeagueSize}>
                  <SelectTrigger data-testid="select-dl-size">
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
                  <SelectTrigger data-testid="select-dl-scoring">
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
                <Label>Draft Position</Label>
                <Select value={draftSlot} onValueChange={setDraftSlot}>
                  <SelectTrigger data-testid="select-dl-slot">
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
                <Label>Evaluate at User Pick #</Label>
                <Input
                  value={userPickNumber}
                  onChange={(e) => setUserPickNumber(e.target.value)}
                  data-testid="input-dl-userpick"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Random Seed (optional)</Label>
                <Input
                  placeholder="Random"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  data-testid="input-dl-seed"
                />
              </div>
              <div className="space-y-1.5">
                <Label>ADP Source</Label>
                <Select value={providerId} onValueChange={setProviderId}>
                  <SelectTrigger data-testid="select-dl-provider">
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
                        {!p.available ? " (Coming Soon)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <Button
                onClick={handleRun}
                disabled={running}
                data-testid="button-run-decisions"
              >
                {running ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Forecasting… {progress}%
                  </>
                ) : (
                  "Run Evaluation"
                )}
              </Button>
              {state && !running && (
                <span className="text-sm text-muted-foreground" data-testid="dl-summary">
                  Evaluating {state.draft.availablePlayers.length} available
                  players at pick {state.draft.currentOverallPick} · forecast:{" "}
                  {state.forecast.simulations.toLocaleString()} sims, seed{" "}
                  {state.forecast.seed}
                </span>
              )}
              {error && (
                <span className="text-sm text-destructive">{error}</span>
              )}
            </div>
          </CardContent>
        </Card>

        {evaluations && diagnostics && (
          <>
            <WeightControls weights={weights} onChange={setWeights} />
            <Tabs defaultValue="evaluations">
              <TabsList>
                <TabsTrigger value="evaluations" data-testid="tab-dl-evals">
                  Evaluations
                </TabsTrigger>
                <TabsTrigger value="diagnostics" data-testid="tab-dl-diag">
                  Diagnostics
                </TabsTrigger>
              </TabsList>
              <TabsContent value="evaluations">
                <div className="grid gap-4 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <EvaluationTable
                      evaluations={evaluations}
                      onSelect={setSelectedId}
                      selectedId={selectedId}
                    />
                  </div>
                  <EvaluationDetail evaluation={selected} />
                </div>
              </TabsContent>
              <TabsContent value="diagnostics">
                <DiagnosticsView diagnostics={diagnostics} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- Weights

function WeightControls({
  weights,
  onChange,
}: {
  weights: Record<string, number>;
  onChange: (w: Record<string, number>) => void;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">
          Component Weights (changes recalculate instantly, no new
          simulations)
        </CardTitle>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onChange({ ...defaultDecisionConfig.weights })}
          data-testid="button-reset-weights"
        >
          Reset
        </Button>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
          {TUNABLE_KEYS.map((key) => (
            <div key={key} className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs">
                  {DECISION_COMPONENT_LABELS[key]}
                </Label>
                <span className="font-mono text-xs">
                  {(weights[key] ?? 0).toFixed(2)}
                </span>
              </div>
              <Slider
                value={[weights[key] ?? 0]}
                min={0}
                max={2}
                step={0.05}
                onValueChange={([v]) => onChange({ ...weights, [key]: v })}
                data-testid={`slider-${key}`}
              />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------ Evaluations

type SortKey =
  | "name"
  | "position"
  | "adp"
  | "overallScore"
  | "value"
  | "forecast"
  | "rosterFit"
  | "marketPressure";

function EvaluationTable({
  evaluations,
  onSelect,
  selectedId,
}: {
  evaluations: DecisionEvaluation[];
  onSelect: (id: string) => void;
  selectedId: string | null;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("overallScore");
  const [asc, setAsc] = useState(false);

  const componentOf = (e: DecisionEvaluation, key: string) =>
    e.components.find((c) => c.key === key);

  const rows = useMemo(() => {
    const valueOf = (e: DecisionEvaluation): number | string => {
      switch (sortKey) {
        case "name":
          return e.name;
        case "position":
          return e.position;
        case "adp":
          return e.adp;
        case "overallScore":
          return e.overallScore;
        default:
          return componentOf(e, sortKey)?.score ?? 0;
      }
    };
    const sorted = [...evaluations];
    sorted.sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (typeof av === "string" || typeof bv === "string") {
        return asc
          ? String(av).localeCompare(String(bv))
          : String(bv).localeCompare(String(av));
      }
      return asc ? av - Number(bv) : Number(bv) - av;
    });
    return sorted.slice(0, 80);
  }, [evaluations, sortKey, asc]);

  const toggle = (key: SortKey) => {
    if (key === sortKey) setAsc(!asc);
    else {
      setSortKey(key);
      setAsc(key === "name" || key === "position" || key === "adp");
    }
  };

  const exportCsv = () => {
    downloadCsv(
      "decision-evaluations.csv",
      toCsv(
        [
          "Player",
          "Position",
          "ADP",
          "Overall Score",
          "Value",
          "Forecast",
          "Roster Fit",
          "Market Pressure",
          "Value Contrib",
          "Forecast Contrib",
          "Roster Contrib",
          "Market Contrib",
        ],
        evaluations.map((e) => [
          e.name,
          e.position,
          e.adp,
          e.overallScore.toFixed(4),
          ...TUNABLE_KEYS.map(
            (k) => componentOf(e, k)?.score.toFixed(4) ?? "0",
          ),
          ...TUNABLE_KEYS.map(
            (k) => componentOf(e, k)?.contribution.toFixed(4) ?? "0",
          ),
        ]),
      ),
    );
  };

  const header = (label: string, key: SortKey) => (
    <TableHead
      className="cursor-pointer select-none whitespace-nowrap"
      onClick={() => toggle(key)}
      data-testid={`dl-sort-${key}`}
    >
      {label}
      {sortKey === key ? (asc ? " ↑" : " ↓") : ""}
    </TableHead>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">
          Available Players (top 80 by current sort)
        </CardTitle>
        <Button variant="outline" size="sm" onClick={exportCsv} data-testid="export-decisions">
          <Download className="mr-1 h-3.5 w-3.5" /> CSV
        </Button>
      </CardHeader>
      <CardContent>
        <div className="max-h-[560px] overflow-auto">
          <Table data-testid="decision-table">
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                {header("Player", "name")}
                {header("Pos", "position")}
                {header("ADP", "adp")}
                {header("Overall", "overallScore")}
                {header("Value", "value")}
                {header("Forecast", "forecast")}
                {header("Roster Fit", "rosterFit")}
                {header("Market", "marketPressure")}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow
                  key={e.playerId}
                  onClick={() => onSelect(e.playerId)}
                  className={`cursor-pointer text-xs ${
                    selectedId === e.playerId ? "bg-muted/60" : ""
                  }`}
                  data-testid={`dl-row-${e.playerId}`}
                >
                  <TableCell className="font-semibold">{e.name}</TableCell>
                  <TableCell>{e.position}</TableCell>
                  <TableCell className="font-mono">
                    {e.adp.toFixed(1)}
                  </TableCell>
                  <TableCell className="font-mono font-semibold">
                    {e.overallScore.toFixed(3)}
                  </TableCell>
                  {TUNABLE_KEYS.map((k) => {
                    const c = componentOf(e, k);
                    return (
                      <TableCell key={k} className="font-mono">
                        {c ? c.score.toFixed(2) : "—"}
                        <span className="ml-1 text-muted-foreground">
                          ({c ? c.contribution.toFixed(2) : "—"})
                        </span>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Cells show component score with weighted contribution in
          parentheses. No player is highlighted as a recommendation.
        </p>
      </CardContent>
    </Card>
  );
}

function FactorList({
  title,
  factors,
}: {
  title: string;
  factors: DecisionFactor[];
}) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-muted-foreground">
        {title}
      </p>
      {factors.length === 0 ? (
        <p className="text-xs text-muted-foreground">—</p>
      ) : (
        <ul className="space-y-1">
          {factors.map((f) => (
            <li
              key={f.component}
              className="flex items-center justify-between text-xs"
              data-testid={`factor-${f.direction}-${f.component}`}
            >
              <span>{DECISION_COMPONENT_LABELS[f.component] ?? f.component}</span>
              <span className="font-mono">
                {f.direction === "positive" ? "+" : "−"}
                {f.magnitude.toFixed(3)} vs pool avg
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EvaluationDetail({
  evaluation,
}: {
  evaluation: DecisionEvaluation | null;
}) {
  if (!evaluation) {
    return (
      <Card>
        <CardContent className="flex h-full min-h-[240px] items-center justify-center text-sm text-muted-foreground">
          Click a player to inspect their evaluation
        </CardContent>
      </Card>
    );
  }
  const stat = (label: string, value: string) => (
    <div className="flex items-center justify-between text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono font-semibold">{value}</span>
    </div>
  );
  const active = evaluation.components.filter((c) => c.weight !== 0);
  return (
    <Card data-testid="decision-detail">
      <CardHeader>
        <CardTitle className="text-base">
          {evaluation.name}{" "}
          <span className="text-muted-foreground">{evaluation.position}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {stat("Overall Score", evaluation.overallScore.toFixed(3))}
        <div className="space-y-1 rounded-md border p-2">
          {active.map((c) => (
            <div
              key={c.key}
              className="flex items-center justify-between text-xs"
            >
              <span>{c.label}</span>
              <span className="font-mono">
                {c.score.toFixed(3)} × {c.weight.toFixed(2)} ={" "}
                {c.contribution.toFixed(3)}
              </span>
            </div>
          ))}
        </div>
        {stat("Fantasy Points", evaluation.inputs.fantasyPoints.toFixed(1))}
        {stat(
          "Value Rank",
          `#${evaluation.inputs.overallRank} (${evaluation.position}${evaluation.inputs.positionalRank})`,
        )}
        {stat(
          "Chance Available",
          `${(evaluation.inputs.chanceAvailable * 100).toFixed(0)}%`,
        )}
        {stat(
          "Avg Simulated Pick",
          evaluation.inputs.avgSimulatedPick?.toFixed(1) ?? "—",
        )}
        {stat(
          "Opponent Demand",
          evaluation.inputs.opponentDemand.toFixed(3),
        )}
        {stat("Roster Fit Type", evaluation.inputs.rosterFitKind)}
        {stat("Lineup Role", evaluation.inputs.lineupRole ?? "depth")}
        {stat(
          "Marginal Lineup Value",
          `${(evaluation.inputs.marginalValue ?? 0).toFixed(1)} pts`,
        )}
        {stat(
          "Replacement Baseline",
          `${(evaluation.inputs.replacementBaseline ?? 0).toFixed(1)} pts`,
        )}
        {evaluation.inputs.displacedPlayerName &&
          stat("Displaced Player", evaluation.inputs.displacedPlayerName)}
        <FactorList
          title="Top Positive Factors"
          factors={evaluation.explanation.topPositiveFactors}
        />
        <FactorList
          title="Top Negative Factors"
          factors={evaluation.explanation.topNegativeFactors}
        />
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------ Diagnostics

function DiagnosticsView({
  diagnostics,
}: {
  diagnostics: ReturnType<typeof buildDecisionDiagnostics>;
}) {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Component diagnostics: {diagnostics.players} players, avg
            overall score{" "}
            <span className="font-mono">
              {diagnostics.avgOverallScore.toFixed(3)}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table data-testid="dl-diagnostics-table">
            <TableHeader>
              <TableRow>
                <TableHead>Component</TableHead>
                <TableHead className="text-right">Weight</TableHead>
                <TableHead className="text-right">Avg Score</TableHead>
                <TableHead className="text-right">Avg Contribution</TableHead>
                <TableHead className="text-right">Contribution %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {diagnostics.components.map((c) => (
                <TableRow key={c.key} data-testid={`dl-diag-${c.key}`}>
                  <TableCell className="font-semibold">
                    {c.label}
                    {c.key === diagnostics.highestWeightedFactor?.key && (
                      <Badge variant="outline" className="ml-2">
                        Highest factor
                      </Badge>
                    )}
                    {c.key === diagnostics.lowestWeightedFactor?.key && (
                      <Badge variant="outline" className="ml-2">
                        Lowest factor
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {c.weight.toFixed(2)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {c.avgScore.toFixed(3)}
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
            Distribution of overall scores
          </CardTitle>
        </CardHeader>
        <CardContent className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={diagnostics.scoreDistribution}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="bin" fontSize={10} />
              <YAxis fontSize={10} />
              <RechartsTooltip />
              <Bar dataKey="count" name="Players" fill="#2563eb" />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
}
