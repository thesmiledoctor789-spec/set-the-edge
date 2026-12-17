import React, { useRef, useState } from "react";
import { Link } from "wouter";
import {
  Download,
  AlertTriangle,
  XCircle,
  FileSpreadsheet,
  TrendingUp,
  TrendingDown,
  Info,
  ShieldAlert,
  ArrowLeft,
  Swords,
  Crown
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { BrandHeader, BrandIdentity } from "@workspace/brand";

import {
  DEFAULT_IRON_THRONE_CSV,
  buildIronThronePlayers,
  IRON_THRONE_BIDS,
  IRON_THRONE_FAAB_BUDGET,
  type IronThroneStudyOptions,
  type IronThroneStudyResult,
  type AuctionEnvironmentResult,
  type IronThroneRecommendation,
  type SlotResult,
  type SensitivityScenario,
  type RankingDiscrepancy,
  type DataQuality as DataQualityResult,
  type IronThroneAssumptions,
} from "@/lib/ironThrone";
import defaultStudyResult from "@/lib/ironThrone/defaultStudyResult.json";
import { IronThroneWorkerClient } from "@/lib/ironThrone/workerClient";

function fmt(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined) return "-";
  return n.toFixed(digits);
}

function fmtPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined) return "-";
  return (n * 100).toFixed(digits) + "%";
}

export default function IronThroneLab() {
  const [csvText, setCsvText] = useState(DEFAULT_IRON_THRONE_CSV);
  const [csvFileName, setCsvFileName] = useState("DEFAULT_IRON_THRONE_CSV");
  const [simsPerSlot, setSimsPerSlot] = useState(10000);
  const [auctionsPerEnv, setAuctionsPerEnv] = useState(50000);
  const [sensitivityTrials, setSensitivityTrials] = useState(2000);
  const [seed, setSeed] = useState(42);

  const [running, setRunning] = useState(false);
  const [progressPhase, setProgressPhase] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IronThroneStudyResult | null>(
    defaultStudyResult as IronThroneStudyResult,
  );

  const workerRef = useRef<IronThroneWorkerClient | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      setCsvText(text);
      setCsvFileName(file.name);
    };
    reader.readAsText(file);
  };

  const handleRestoreDefaultCsv = () => {
    setCsvText(DEFAULT_IRON_THRONE_CSV);
    setCsvFileName("DEFAULT_IRON_THRONE_CSV");
  };

  const handleRun = async () => {
    setError(null);
    setResult(null);

    const actualSims = Math.max(10000, simsPerSlot);
    setSimsPerSlot(actualSims);

    try {
      // Validate CSV
      buildIronThronePlayers(csvText);
    } catch (e: any) {
      setError(`CSV Validation Error: ${e.message}`);
      return;
    }

    setRunning(true);
    setProgressPhase("Starting...");
    setProgressPct(0);

    const client = new IronThroneWorkerClient();
    workerRef.current = client;

    const options: IronThroneStudyOptions = {
      csvText,
      simulationsPerSlot: actualSims,
      auctionsPerEnvironment: auctionsPerEnv,
      sensitivityTrials,
      seed,
    };

    try {
      const res = await client.run(options, {
        onProgress: (phase, pct) => {
          setProgressPhase(phase);
          setProgressPct(pct);
        },
      });
      setResult(res);
    } catch (e: any) {
      if (e.message !== "Simulation cancelled.") {
        setError(e.message || "An error occurred during simulation.");
      }
    } finally {
      setRunning(false);
      workerRef.current = null;
    }
  };

  const handleCancel = () => {
    if (workerRef.current) {
      workerRef.current.cancel();
      setRunning(false);
      setProgressPhase("Cancelled");
    }
  };

  const downloadJson = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `iron-throne-result-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadSlotCsv = () => {
    if (!result) return;
    const headers = ["Slot", "Model Champ %", "Top 3 %", "Playoff %", "ADP Baseline Champ %", "Edge pp", "Avg Proj", "Avg Starter Proj", "Avg Roster Strength", "Per-Round Modal Picks (not one roster)"];
    const rows = result.slots.map(s => [
      s.slot,
      (s.modelChampionshipPct * 100).toFixed(2),
      (s.modelTop3Pct * 100).toFixed(2),
      (s.modelPlayoffPct * 100).toFixed(2),
      (s.adpBaselineChampPct * 100).toFixed(2),
      (s.rankingEdge * 100).toFixed(2),
      s.avgProjection.toFixed(1),
      s.avgStarterProjection.toFixed(1),
      s.avgRosterStrength.toFixed(1),
      s.representativeRoster.join(" | ")
    ].join(","));
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `iron-throne-slots-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadBidCsv = () => {
    if (!result) return;
    const headers = [
      "Environment",
      "Bid",
      "Expected Slot",
      "P Slot 1",
      "P Slot 2",
      "P Slot 3",
      "P Top 5",
      "Expected Model Draft Equity",
      "FAAB Remaining",
    ];
    const rows = result.auctionEnvironments.flatMap((environment) =>
      environment.bidResults.map((bid) => [
        environment.environment,
        bid.bid,
        bid.expectedSlot.toFixed(3),
        bid.p1.toFixed(6),
        bid.p2.toFixed(6),
        bid.p3.toFixed(6),
        bid.top5.toFixed(6),
        bid.expectedChampionship.toFixed(6),
        bid.faabRemaining,
      ].join(",")),
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `iron-throne-bids-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-amber-500/30 pb-20">
      <BrandHeader variant="tool" innerClassName="mx-auto max-w-7xl">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
            <Link
              href="/"
              aria-label="Back to Draft Assistant"
              className="brand-nav__link shrink-0 px-2"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <Link href="/" className="min-w-0 shrink-0">
              <BrandIdentity
                variant="tool"
                wordmark="responsive"
              />
            </Link>
            <div className="hidden h-6 w-px bg-border/70 sm:block" />
            <Crown className="h-5 w-5 shrink-0 text-primary" />
            <h1 className="truncate font-display text-lg font-bold tracking-tight text-foreground sm:text-xl">
              The Iron Throne{" "}
              <span className="ml-2 hidden font-normal text-muted-foreground sm:inline">
                Simulation Lab
              </span>
            </h1>
          </div>
          <div className="shrink-0">
            <Badge variant="outline" className="text-xs text-muted-foreground">
              v1.2.0
            </Badge>
          </div>
      </BrandHeader>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 space-y-8">
        {!result && !running && (
          <div className="grid gap-8 md:grid-cols-12 items-start">
            <div className="md:col-span-8 space-y-6">
              <div>
                <h2 className="text-3xl font-display font-extrabold tracking-tight mb-2">Claim Your Seat</h2>
                <p className="text-slate-400 text-lg leading-relaxed max-w-3xl">
                  The Iron Throne is a high-stakes draft decision room. Upload your exact rankings, run deep Monte Carlo simulations against diverse opponent archetypes, and discover the exact FAAB budget you should spend to secure your optimal draft slot.
                  Every manager starts with $150; bids buy snake-draft position, not players.
                </p>
              </div>

              <Card className="bg-slate-900 border-slate-800">
                <CardHeader>
                  <CardTitle className="text-lg text-slate-200">Simulation Parameters</CardTitle>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="space-y-2">
                      <Label className="text-slate-400">Sims per Slot</Label>
                      <Input
                        type="number"
                        min={10000}
                        value={simsPerSlot}
                        onChange={(e) => setSimsPerSlot(parseInt(e.target.value) || 10000)}
                        className="bg-slate-950 border-slate-800 text-slate-200 font-mono"
                      />
                      <p className="text-[10px] text-slate-500">Min 10,000 for statistical validity.</p>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-slate-400">Auctions / Env</Label>
                      <Input
                        type="number"
                        value={auctionsPerEnv}
                        onChange={(e) => setAuctionsPerEnv(parseInt(e.target.value) || 50000)}
                        className="bg-slate-950 border-slate-800 text-slate-200 font-mono"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-slate-400">Sensitivity Trials</Label>
                      <Input
                        type="number"
                        value={sensitivityTrials}
                        onChange={(e) => setSensitivityTrials(parseInt(e.target.value) || 2000)}
                        className="bg-slate-950 border-slate-800 text-slate-200 font-mono"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-slate-400">RNG Seed</Label>
                      <Input
                        type="number"
                        value={seed}
                        onChange={(e) => setSeed(parseInt(e.target.value) || 42)}
                        className="bg-slate-950 border-slate-800 text-slate-200 font-mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 pt-4 border-t border-slate-800">
                    <Label className="text-slate-400 flex justify-between">
                      <span>JOE Ranking CSV</span>
                      {csvFileName !== "DEFAULT_IRON_THRONE_CSV" && (
                        <button onClick={handleRestoreDefaultCsv} className="text-amber-500 hover:text-amber-400 text-xs">
                          Restore Default
                        </button>
                      )}
                    </Label>
                    <div className="flex gap-2 items-center">
                      <Input
                        type="file"
                        accept=".csv"
                        onChange={handleFileChange}
                        className="bg-slate-950 border-slate-800 text-slate-300 w-full max-w-sm file:text-slate-300"
                      />
                      <span className="text-sm text-slate-500 font-mono truncate">{csvFileName}</span>
                    </div>
                  </div>

                  {error && (
                    <div className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-md flex items-start gap-3">
                      <AlertTriangle className="h-5 w-5 text-rose-500 shrink-0 mt-0.5" />
                      <p className="text-sm text-rose-400 font-medium">{error}</p>
                    </div>
                  )}

                  <Button
                    size="lg"
                    onClick={handleRun}
                    className="w-full sm:w-auto bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold tracking-wide mt-2"
                  >
                    <Swords className="mr-2 h-5 w-5" />
                    Forge The Throne
                  </Button>
                </CardContent>
              </Card>
            </div>
            
            <div className="md:col-span-4 space-y-4">
              <Card className="bg-slate-900/50 border-slate-800">
                <CardContent className="p-6 text-sm text-slate-400 space-y-4">
                  <h3 className="font-semibold text-slate-200">How It Works</h3>
                  <ul className="space-y-2 list-disc pl-4 marker:text-slate-600">
                    <li>Uses your CSV as JOE&apos;s exact ranked prefix, not as an availability limit.</li>
                    <li>Tests your personal ranks vs Market ADP across 14 slots.</li>
                    <li>Runs 140,000+ distinct full-roster mock drafts.</li>
                    <li>Simulates blind FAAB bidding to map draft equity against bid efficiency.</li>
                    <li>Evaluates sensitivity scenarios to stress-test your ranks.</li>
                  </ul>
                  <div className="pt-2">
                    <Badge variant="outline" className="border-slate-700 bg-slate-900">14 Teams</Badge>
                    <Badge variant="outline" className="border-slate-700 bg-slate-900 ml-2">Full PPR</Badge>
                    <Badge variant="outline" className="border-amber-800/60 bg-amber-950/20 text-amber-300 ml-2">$150 FAAB</Badge>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {running && (
          <Card className="max-w-2xl mx-auto bg-slate-900 border-amber-500/30 overflow-hidden relative mt-16">
            <div className="absolute inset-0 bg-amber-500/5 animate-pulse" />
            <CardContent className="p-10 flex flex-col items-center justify-center space-y-6 relative z-10">
              <Crown className="h-12 w-12 text-amber-500 animate-bounce" />
              <div className="text-center space-y-2 w-full">
                <h2 className="text-2xl font-display font-bold text-slate-100">Simulating Outcomes</h2>
                <p className="text-slate-400 font-mono text-sm capitalize">{progressPhase}</p>
              </div>
              <div className="w-full max-w-md space-y-2">
                <Progress value={progressPct * 100} className="h-2 bg-slate-800" />
                <p className="text-right text-xs text-slate-500 font-mono">{(progressPct * 100).toFixed(1)}%</p>
              </div>
              <Button variant="outline" onClick={handleCancel} className="mt-4 border-slate-700 text-slate-300 hover:text-rose-400 hover:bg-rose-950/30">
                <XCircle className="mr-2 h-4 w-4" /> Cancel Run
              </Button>
            </CardContent>
          </Card>
        )}

        {result && (
          <div className="space-y-12 animate-in fade-in duration-500">
            {/* Header Actions */}
            <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
              <div>
                <h2 className="text-2xl font-display font-bold text-slate-100">The Verdict</h2>
                <p className="text-slate-400 text-sm mt-1">{result.simulationsPerSlot.toLocaleString()} trials/slot • Seed {result.seed}</p>
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:justify-end">
                <Button variant="outline" size="sm" onClick={downloadSlotCsv} className="border-slate-700 bg-slate-900 text-slate-300 hover:text-amber-500">
                  <FileSpreadsheet className="mr-2 h-4 w-4" /> Slot Data
                </Button>
                <Button variant="outline" size="sm" onClick={downloadBidCsv} className="border-slate-700 bg-slate-900 text-slate-300 hover:text-amber-500">
                  <FileSpreadsheet className="mr-2 h-4 w-4" /> Bid Data
                </Button>
                <Button variant="outline" size="sm" onClick={downloadJson} className="border-slate-700 bg-slate-900 text-slate-300 hover:text-amber-500">
                  <Download className="mr-2 h-4 w-4" /> Full JSON
                </Button>
                <Button variant="default" size="sm" onClick={() => setResult(null)} className="bg-slate-800 text-slate-200 hover:bg-slate-700">
                  New Run
                </Button>
              </div>
            </div>

            {/* Concise Recommendation */}
            <RecommendationCard
              rec={result.recommendationObject}
              budget={IRON_THRONE_FAAB_BUDGET}
              mixedAuction={result.auctionEnvironments.find(
                (environment) => environment.environment === "mixed",
              )}
            />

            {/* Main Tabs */}
            <Tabs defaultValue="slots" className="w-full">
              <TabsList className="bg-slate-900 border border-slate-800 p-1 w-full justify-start overflow-x-auto">
                <TabsTrigger value="slots" className="data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm">Draft Slots</TabsTrigger>
                <TabsTrigger value="auction" className="data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm">Blind Bidding</TabsTrigger>
                <TabsTrigger value="rosters" className="data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm">Round Paths</TabsTrigger>
                <TabsTrigger value="sensitivity" className="data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm">Sensitivity Analysis</TabsTrigger>
                <TabsTrigger value="data" className="data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm">Data & Caveats</TabsTrigger>
              </TabsList>

              <div className="mt-6">
                <TabsContent value="slots" className="space-y-8 m-0">
                  <SlotComparisons slots={result.slots} bestSlot={result.recommendationObject.bestSlot} />
                  <SlotTable slots={result.slots} bestSlot={result.recommendationObject.bestSlot} />
                </TabsContent>

                <TabsContent value="auction" className="m-0">
                  <AuctionTable envs={result.auctionEnvironments} budget={IRON_THRONE_FAAB_BUDGET} />
                </TabsContent>

                <TabsContent value="rosters" className="m-0">
                  <ExpectedRosters slots={result.slots} />
                </TabsContent>

                <TabsContent value="sensitivity" className="m-0">
                  <SensitivityTable scenarios={result.sensitivity} />
                </TabsContent>

                <TabsContent value="data" className="space-y-8 m-0">
                  <RankingDiscrepancies discrepancies={result.rankingDiscrepancies} />
                  <DataQuality quality={result.dataQuality} assumptions={result.assumptions} />
                </TabsContent>
              </div>
            </Tabs>
          </div>
        )}
      </main>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Components
// ─────────────────────────────────────────────────────────────────────────────

function RecommendationCard({
  rec,
  budget,
  mixedAuction,
}: {
  rec: IronThroneRecommendation;
  budget: number;
  mixedAuction?: AuctionEnvironmentResult;
}) {
  const [retainedValuePer10Pp, setRetainedValuePer10Pp] = useState(0.1);
  const retainedValueFraction = retainedValuePer10Pp / 100;
  const assumptionAdjusted = (mixedAuction?.bidResults ?? []).reduce<
    AuctionEnvironmentResult["bidResults"][number] | null
  >((best, bid) => {
    if (!best) return bid;
    const utility =
      bid.expectedChampionship +
      (bid.faabRemaining / 10) * retainedValueFraction;
    const bestUtility =
      best.expectedChampionship +
      (best.faabRemaining / 10) * retainedValueFraction;
    return utility > bestUtility ? bid : best;
  }, null);
  const draftOnlyResult = mixedAuction?.bidResults.find(
    (bid) => bid.bid === rec.draftOnlyOptimalBid,
  );

  return (
    <Card className="bg-gradient-to-br from-slate-900 to-slate-950 border-amber-500/30 overflow-hidden relative">
      <div className="absolute top-0 left-0 w-1 h-full bg-amber-500" />
      <CardContent className="p-6 sm:p-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-6">
            <div>
              <h3 className="text-amber-500 font-bold uppercase tracking-wider text-sm mb-2 flex items-center gap-2">
                <Crown className="h-4 w-4" /> Strategic Directive
              </h3>
              <p className="text-xl sm:text-2xl font-display leading-snug text-slate-100">
                Draft-only ceiling: <span className="text-amber-500">${rec.draftOnlyOptimalBid}</span> in the mixed room.
                <span className="block text-slate-400 text-lg mt-2">
                  With retained FAAB valued at {retainedValuePer10Pp.toFixed(2)}pp per $10, the assumption-adjusted bid is ${assumptionAdjusted?.bid ?? 0}.
                </span>
              </p>
              <p className="text-sm text-slate-400 leading-relaxed">
                Slot {rec.bestSlot} leads the draft-only study; slot {rec.bestAlternativeSlot} is the strongest alternative.
                No single full-season optimum is claimed because waiver-wire value is not simulated.
              </p>
              <div className="rounded-md border border-slate-800 bg-slate-950/60 p-4">
                <Label htmlFor="retained-faab-value" className="text-xs uppercase tracking-wider text-slate-400">
                  Your retained-FAAB hurdle: model-equity value per $10 kept
                </Label>
                <div className="mt-2 flex items-center gap-3">
                  <Input
                    id="retained-faab-value"
                    type="number"
                    min={0}
                    step={0.01}
                    value={retainedValuePer10Pp}
                    onChange={(event) =>
                      setRetainedValuePer10Pp(
                        Math.max(0, Number(event.target.value) || 0),
                      )
                    }
                    className="w-28 border-slate-700 bg-slate-900 font-mono text-slate-100"
                  />
                  <span className="text-sm text-slate-500">percentage points per $10</span>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  The selected bid maximizes draft equity plus your stated value for every $10 of FAAB left.
                </p>
              </div>
            </div>
            
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-800">
              <div>
                <p className="text-slate-500 text-xs uppercase tracking-wider">Target Slot</p>
                <p className="text-2xl font-mono text-slate-100 mt-1">{rec.bestSlot}</p>
              </div>
              <div>
                <p className="text-slate-500 text-xs uppercase tracking-wider">Optimal Bid</p>
                <p className="text-2xl font-mono text-amber-500 mt-1">${rec.draftOnlyOptimalBid}</p>
              </div>
              <div>
                <p className="text-slate-500 text-xs uppercase tracking-wider">Marginal Heuristic</p>
                <p className="text-2xl font-mono text-emerald-400 mt-1">${rec.recommendedEfficiencyBid}</p>
              </div>
              <div>
                <p className="text-slate-500 text-xs uppercase tracking-wider">Avg Edge</p>
                <p className="text-2xl font-mono text-sky-400 mt-1">
                  {rec.avgPersonalEdgePp > 0 ? "+" : ""}{rec.avgPersonalEdgePp.toFixed(1)}
                  <span className="text-sm">pp</span>
                </p>
              </div>
            </div>
          </div>
          
          <div className="bg-slate-900/80 rounded-lg p-5 border border-slate-800 flex flex-col justify-center">
            <h4 className="text-slate-300 font-medium mb-3">Assumption-adjusted bid: ${assumptionAdjusted?.bid ?? 0}</h4>
            <div className="space-y-3">
              <div className="flex justify-between items-end">
                <span className="text-slate-500 text-sm">Expected Slot</span>
                <span className="font-mono text-lg text-slate-200">{assumptionAdjusted?.expectedSlot.toFixed(1) ?? "-"}</span>
              </div>
              <div className="flex justify-between items-end">
                <span className="text-slate-500 text-sm">Slot 1 Probability</span>
                <span className="font-mono text-lg text-slate-200">{fmtPct(assumptionAdjusted?.p1)}</span>
              </div>
              <div className="flex justify-between items-end pt-3 border-t border-slate-800">
                <span className="text-slate-400 font-medium text-sm">Model Draft Equity</span>
                <span className="font-mono text-xl text-amber-500 font-bold">{fmtPct(assumptionAdjusted?.expectedChampionship)}</span>
              </div>
            </div>
          </div>
        </div>
        <div className="mt-6 rounded-md border border-slate-800 bg-slate-950/70 p-4">
          <p className="text-sm leading-relaxed text-slate-300">
            The ${rec.draftOnlyOptimalBid} draft-only bid maps to expected slot {draftOnlyResult?.expectedSlot.toFixed(1) ?? "-"} and {fmtPct(draftOnlyResult?.expectedChampionship)} model draft equity.
            {" "}Under your current retained-FAAB hurdle, ${assumptionAdjusted?.bid ?? 0} preserves ${assumptionAdjusted?.faabRemaining ?? budget} and gives up {fmtPct(
              Math.max(
                0,
                (draftOnlyResult?.expectedChampionship ?? 0) -
                  (assumptionAdjusted?.expectedChampionship ?? 0),
              ),
              2,
            )} model draft equity.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            Full-season EV is not modeled: retained FAAB has unknown waiver value. The editable hurdle above makes that missing assumption explicit instead of fabricating waiver value.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function SlotComparisons({ slots, bestSlot }: { slots: SlotResult[], bestSlot: number }) {
  const compareSlots = [1, 2, 4, 6, 8, 10, 14];
  const data = compareSlots.map(num => slots.find(s => s.slot === num)).filter(Boolean) as SlotResult[];

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
      {data.map(s => {
        const isBest = s.slot === bestSlot;
        return (
          <Card key={s.slot} className={`bg-slate-900 border ${isBest ? 'border-amber-500/50 shadow-[0_0_15px_rgba(217,101,42,0.12)]' : 'border-slate-800'}`}>
            <CardContent className="p-4 flex flex-col items-center text-center space-y-2">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold font-mono text-sm ${isBest ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>
                {s.slot}
              </div>
              <div>
                <p className={`text-lg font-mono font-bold ${isBest ? 'text-amber-500' : 'text-slate-200'}`}>
                  {fmtPct(s.modelChampionshipPct)}
                </p>
                <p className="text-[10px] text-slate-500 uppercase tracking-wide">Model Equity</p>
              </div>
              {s.slot === 1 && (
                <Badge variant="secondary" className="bg-slate-800/50 text-[10px] mt-1 text-slate-400 border-0">Gibbs Value</Badge>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function SlotTable({ slots, bestSlot }: { slots: SlotResult[], bestSlot: number }) {
  const sorted = [...slots].sort((a, b) => b.modelChampionshipPct - a.modelChampionshipPct);

  return (
    <Card className="bg-slate-900 border-slate-800 overflow-hidden">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="bg-slate-950/50">
            <TableRow className="border-slate-800 hover:bg-transparent">
              <TableHead className="text-slate-400">Rank</TableHead>
              <TableHead className="text-slate-400">Slot</TableHead>
              <TableHead className="text-right text-slate-400">Model Champ</TableHead>
              <TableHead className="text-right text-slate-400 hidden sm:table-cell">Top 3</TableHead>
              <TableHead className="text-right text-slate-400 hidden sm:table-cell">Playoff %</TableHead>
              <TableHead className="text-right text-slate-400">Vs ADP</TableHead>
              <TableHead className="text-right text-slate-400 hidden md:table-cell">Avg Proj</TableHead>
              <TableHead className="text-right text-slate-400 hidden lg:table-cell">Median (IQR)</TableHead>
              <TableHead className="text-right text-slate-400 hidden lg:table-cell">Starter Proj</TableHead>
              <TableHead className="text-right text-slate-400">Roster STR</TableHead>
              <TableHead className="text-right text-slate-400 hidden xl:table-cell">Gibbs Path</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((s, i) => {
              const isBest = s.slot === bestSlot;
              return (
                <TableRow key={s.slot} className={`border-slate-800 ${isBest ? 'bg-amber-500/5' : ''}`}>
                  <TableCell className="font-mono text-slate-500">{i + 1}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className={`font-mono font-bold ${isBest ? 'text-amber-500' : 'text-slate-200'}`}>{s.slot}</span>
                      {isBest && <Crown className="h-3 w-3 text-amber-500" />}
                    </div>
                  </TableCell>
                  <TableCell className={`text-right font-mono font-bold ${isBest ? 'text-amber-500' : 'text-slate-200'}`}>
                    {fmtPct(s.modelChampionshipPct)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-slate-400 hidden sm:table-cell">
                    {fmtPct(s.modelTop3Pct)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-slate-400 hidden sm:table-cell">
                    {fmtPct(s.modelPlayoffPct)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    <span className={s.rankingEdge > 0 ? "text-emerald-400" : s.rankingEdge < 0 ? "text-rose-400" : "text-slate-500"}>
                      {s.rankingEdge > 0 ? "+" : ""}{(s.rankingEdge * 100).toFixed(1)}<span className="text-[10px]">pp</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-right font-mono text-slate-400 hidden md:table-cell">
                    {fmt(s.avgProjection)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-slate-400 hidden lg:table-cell">
                    {fmt(s.medianProjection)} <span className="text-slate-600">({fmt(s.p25Projection)}–{fmt(s.p75Projection)})</span>
                  </TableCell>
                  <TableCell className="text-right font-mono text-slate-400 hidden lg:table-cell">
                    {fmt(s.avgStarterProjection)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-slate-300">
                    {fmt(s.avgRosterStrength)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-slate-400 hidden xl:table-cell">
                    {fmtPct(s.gibbsFrequency)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}

function ExpectedRosters({ slots }: { slots: SlotResult[] }) {
  // Sort slots 1-14 normally for viewing rosters
  const sorted = [...slots].sort((a, b) => a.slot - b.slot);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 mb-4">
        <Info className="h-5 w-5 text-slate-400" />
        <p className="text-sm text-slate-400">Per-round modal paths show the most frequently drafted player in each round. Because each round is aggregated independently, the 15 names are not claimed to be one jointly realizable roster.</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {sorted.map(s => (
          <Card key={s.slot} className="bg-slate-900 border-slate-800">
            <CardHeader className="py-3 px-4 border-b border-slate-800 bg-slate-950/30">
              <div className="flex justify-between items-center">
                <CardTitle className="text-base text-slate-200 flex items-center gap-2">
                  <span className="font-mono text-slate-500 text-sm">SLOT</span> {s.slot}
                </CardTitle>
                <Badge variant="outline" className="border-slate-700 bg-slate-900 text-amber-500 font-mono">
                  {fmtPct(s.modelChampionshipPct)} EQ
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-slate-800/50">
                <div className="p-4 bg-slate-900/20">
                  <p className="text-xs text-slate-500 mb-2 uppercase tracking-wider font-semibold">Rounds 1-8 Common Path</p>
                  <div className="flex flex-wrap gap-1.5">
                    {s.topEarlyPicks.slice(0, 8).map((p, i) => (
                      <Badge key={i} variant="secondary" className="bg-slate-800 text-slate-300 font-normal border-slate-700">
                        <span className="text-slate-500 mr-1.5">{p.round}.{s.slot}</span>
                        {p.name} <span className="text-[10px] text-slate-500 ml-1">{p.position} · {fmtPct(p.frequency, 0)}</span>
                      </Badge>
                    ))}
                  </div>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500 mb-2 uppercase tracking-wider font-semibold">Per-Round Modal Picks (not one roster)</p>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    {s.representativeRoster.join(" • ")}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function AuctionTable({ envs, budget }: { envs: AuctionEnvironmentResult[], budget: number }) {
  const [activeEnv, setActiveEnv] = useState<string>("mixed");
  
  const env = envs.find(e => e.environment === activeEnv) || envs[0];
  if (!env) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between gap-4 items-start sm:items-center">
        <p className="text-sm text-slate-400 max-w-2xl">
          Evaluates FAAB bids from $0 to ${budget}. These are draft-only model-equity results; retained FAAB has no assigned waiver value here.
        </p>
        <div className="flex bg-slate-900 rounded-md border border-slate-800 p-1">
          {envs.map(e => (
            <button
              key={e.environment}
              onClick={() => setActiveEnv(e.environment)}
              className={`px-3 py-1.5 text-xs font-medium rounded capitalize transition-colors ${e.environment === activeEnv ? 'bg-slate-800 text-amber-500' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {e.environment}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <Card className="bg-slate-900 border-slate-800">
          <CardContent className="p-4 flex flex-col justify-center items-center text-center h-full space-y-1">
            <span className="text-slate-500 text-xs uppercase tracking-wider">Optimal Bid</span>
            <span className="text-2xl font-mono text-amber-500">${env.optimalBid}</span>
            <span className="text-[10px] text-slate-500">Highest absolute equity</span>
          </CardContent>
        </Card>
        <Card className="bg-slate-900 border-slate-800 border-emerald-900/30">
          <CardContent className="p-4 flex flex-col justify-center items-center text-center h-full space-y-1 relative overflow-hidden">
            <div className="absolute top-0 w-full h-0.5 bg-emerald-500/20" />
            <span className="text-emerald-500/70 text-xs uppercase tracking-wider font-semibold">Marginal Heuristic</span>
            <span className="text-2xl font-mono text-emerald-400">${env.efficiencyKneeBid}</span>
            <span className="text-[10px] text-slate-500">Largest one-step equity gain per dollar</span>
          </CardContent>
        </Card>
        <Card className="bg-slate-900 border-slate-800">
          <CardContent className="p-4 flex flex-col justify-center items-center text-center h-full space-y-1">
            <span className="text-slate-500 text-xs uppercase tracking-wider">Marginal Stop</span>
            <span className="text-2xl font-mono text-rose-400">${env.marginalStopBid}</span>
            <span className="text-[10px] text-slate-500">+$10 yields zero/negative gain</span>
          </CardContent>
        </Card>
        <Card className="bg-slate-900 border-slate-800">
          <CardContent className="p-4 flex flex-col justify-center items-center text-center h-full space-y-1">
            <span className="text-slate-500 text-xs uppercase tracking-wider">Break-Even Hurdle</span>
            <span className="text-2xl font-mono text-slate-200">+{(env.breakEvenGainPer10 * 100).toFixed(3)}<span className="text-sm">pp</span></span>
            <span className="text-[10px] text-slate-500">Break-even gain per $10</span>
          </CardContent>
        </Card>
      </div>

      <Card className="bg-slate-900 border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-slate-950/50">
              <TableRow className="border-slate-800 hover:bg-transparent">
                <TableHead className="text-slate-400">Bid ($)</TableHead>
                <TableHead className="text-right text-slate-400">Exp. Slot</TableHead>
                <TableHead className="text-right text-slate-400">P(Slot 1)</TableHead>
                <TableHead className="text-right text-slate-400 hidden md:table-cell">P(Slot 2)</TableHead>
                <TableHead className="text-right text-slate-400 hidden md:table-cell">P(Slot 3)</TableHead>
                <TableHead className="text-right text-slate-400">P(Top 5)</TableHead>
                <TableHead className="text-right text-slate-400">Exp. Equity</TableHead>
                <TableHead className="text-right text-slate-400">FAAB Rem.</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {env.bidResults.map(r => {
                const isKnee = r.bid === env.efficiencyKneeBid;
                const isOptimal = r.bid === env.optimalBid;
                return (
                  <TableRow key={r.bid} className={`border-slate-800 ${isKnee ? 'bg-emerald-500/5' : isOptimal ? 'bg-amber-500/5' : ''}`}>
                    <TableCell className="font-mono">
                      <div className="flex items-center gap-2">
                        <span className={isKnee ? "text-emerald-400 font-bold" : isOptimal ? "text-amber-500 font-bold" : "text-slate-200"}>${r.bid}</span>
                        {isKnee && <Badge variant="outline" className="text-[9px] h-4 px-1 bg-emerald-950/30 text-emerald-400 border-emerald-800">KNEE</Badge>}
                        {isOptimal && <Badge variant="outline" className="text-[9px] h-4 px-1 bg-amber-950/30 text-amber-500 border-amber-800">OPT</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-slate-300">{fmt(r.expectedSlot)}</TableCell>
                    <TableCell className="text-right font-mono text-slate-300">{fmtPct(r.p1)}</TableCell>
                    <TableCell className="text-right font-mono text-slate-300 hidden md:table-cell">{fmtPct(r.p2)}</TableCell>
                    <TableCell className="text-right font-mono text-slate-300 hidden md:table-cell">{fmtPct(r.p3)}</TableCell>
                    <TableCell className="text-right font-mono text-slate-300">{fmtPct(r.top5)}</TableCell>
                    <TableCell className={`text-right font-mono font-bold ${isKnee ? 'text-emerald-400' : isOptimal ? 'text-amber-500' : 'text-slate-200'}`}>
                      {fmtPct(r.expectedChampionship)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-slate-400">${r.faabRemaining}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}

function SensitivityTable({ scenarios }: { scenarios: SensitivityScenario[] }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-4">
        <ShieldAlert className="h-5 w-5 text-slate-400" />
        <p className="text-sm text-slate-400">Measures slot-equity resilience against adverse draft conditions. Deltas use a paired baseline; bid impact reweights the mixed-room auction with only the tested slot changed.</p>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {scenarios.filter(s => s.name !== "Baseline").map((s, i) => (
          <Card key={i} className="bg-slate-900 border-slate-800">
            <CardContent className="p-5 flex flex-col md:flex-row gap-6 items-start md:items-center justify-between">
              <div className="space-y-1 flex-1">
                <div className="flex items-center gap-3">
                  <h4 className="font-semibold text-slate-200">{s.name}</h4>
                  <Badge variant="outline" className="border-slate-700 bg-slate-950 text-slate-400 font-mono">Slot {s.slot}</Badge>
                </div>
                <p className="text-sm text-slate-400">{s.description}</p>
              </div>
              
              <div className="flex gap-8 items-center bg-slate-950 rounded-lg p-3 border border-slate-800/50 min-w-max">
                <div className="text-center">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">Equity</p>
                  <p className="font-mono text-lg text-slate-200">{fmtPct(s.joeChampionship)}</p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">Impact</p>
                  <div className="flex items-center justify-center gap-1 font-mono text-lg">
                    {s.deltaVsBaseline > 0 ? (
                      <TrendingUp className="h-4 w-4 text-emerald-400" />
                    ) : s.deltaVsBaseline < 0 ? (
                      <TrendingDown className="h-4 w-4 text-rose-400" />
                    ) : null}
                    <span className={s.deltaVsBaseline > 0 ? "text-emerald-400" : s.deltaVsBaseline < 0 ? "text-rose-400" : "text-slate-500"}>
                      {s.deltaVsBaseline > 0 ? "+" : ""}{(s.deltaVsBaseline * 100).toFixed(1)}<span className="text-[10px]">pp</span>
                    </span>
                  </div>
                </div>
                <div className="text-center">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">Draft-Only Bid</p>
                  <p className="font-mono text-lg text-slate-200">
                    ${s.draftOnlyOptimalBid}
                    <span className={s.optimalBidDelta > 0 ? "text-rose-400 text-xs ml-1" : s.optimalBidDelta < 0 ? "text-emerald-400 text-xs ml-1" : "text-slate-500 text-xs ml-1"}>
                      ({s.optimalBidDelta > 0 ? "+" : ""}{s.optimalBidDelta})
                    </span>
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function RankingDiscrepancies({ discrepancies }: { discrepancies: RankingDiscrepancy[] }) {
  const premiums = discrepancies.filter(d => d.direction === "personal_premium").slice(0, 10);
  const discounts = discrepancies.filter(d => d.direction === "personal_discount").slice(0, 10);

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-slate-200 mb-1">Primary Value Drivers</h3>
        <p className="text-sm text-slate-400">CSV-ranked players where JOE&apos;s My Overall Rank deviates most significantly from market ADP. These form the core of the draft edge (or risk).</p>
      </div>

      {premiums.length === 0 && discounts.length === 0 ? (
        <Card className="bg-slate-900 border-slate-800">
          <CardContent className="py-8 text-center text-sm text-slate-400">
            No meaningful JOE-versus-market ranking deviations were found in this CSV.
          </CardContent>
        </Card>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="bg-slate-900 border-emerald-900/30">
          <CardHeader className="py-4 border-b border-slate-800 bg-emerald-500/5">
            <CardTitle className="text-emerald-400 text-sm uppercase tracking-wider flex items-center gap-2">
              <TrendingUp className="h-4 w-4" /> Personal Premiums
            </CardTitle>
            <CardDescription className="text-slate-400 text-xs">Players you value higher than the market.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="border-slate-800 hover:bg-transparent">
                  <TableHead className="text-slate-500 h-8">Player</TableHead>
                  <TableHead className="text-right text-slate-500 h-8">JOE Overall</TableHead>
                  <TableHead className="text-right text-slate-500 h-8">ADP</TableHead>
                  <TableHead className="text-right text-slate-500 h-8">Delta</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {premiums.map(p => (
                  <TableRow key={`${p.position}:${p.name}`} className="border-slate-800/50">
                    <TableCell className="py-2">
                      <span className="text-slate-300 font-medium">{p.name}</span>
                      <span className="text-[10px] text-slate-500 ml-1.5">{p.position}</span>
                    </TableCell>
                    <TableCell className="text-right py-2 font-mono text-slate-300">{p.joeOverallRank}</TableCell>
                    <TableCell className="text-right py-2 font-mono text-slate-500">{fmt(p.adp)}</TableCell>
                    <TableCell className="text-right py-2 font-mono text-emerald-400 font-bold">+{Math.abs(p.delta)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="bg-slate-900 border-rose-900/30">
          <CardHeader className="py-4 border-b border-slate-800 bg-rose-500/5">
            <CardTitle className="text-rose-400 text-sm uppercase tracking-wider flex items-center gap-2">
              <TrendingDown className="h-4 w-4" /> Personal Fades
            </CardTitle>
            <CardDescription className="text-slate-400 text-xs">Players you value lower than the market.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="border-slate-800 hover:bg-transparent">
                  <TableHead className="text-slate-500 h-8">Player</TableHead>
                  <TableHead className="text-right text-slate-500 h-8">JOE Overall</TableHead>
                  <TableHead className="text-right text-slate-500 h-8">ADP</TableHead>
                  <TableHead className="text-right text-slate-500 h-8">Delta</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {discounts.map(p => (
                  <TableRow key={`${p.position}:${p.name}`} className="border-slate-800/50">
                    <TableCell className="py-2">
                      <span className="text-slate-300 font-medium">{p.name}</span>
                      <span className="text-[10px] text-slate-500 ml-1.5">{p.position}</span>
                    </TableCell>
                    <TableCell className="text-right py-2 font-mono text-slate-300">{p.joeOverallRank}</TableCell>
                    <TableCell className="text-right py-2 font-mono text-slate-500">{fmt(p.adp)}</TableCell>
                    <TableCell className="text-right py-2 font-mono text-rose-400 font-bold">−{Math.abs(p.delta)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
      )}
    </div>
  );
}

function DataQuality({
  quality,
  assumptions,
}: {
  quality: DataQualityResult;
  assumptions: IronThroneAssumptions;
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <Card className="bg-slate-900 border-slate-800">
        <CardHeader className="pb-3 border-b border-slate-800">
          <CardTitle className="text-base text-slate-200">Data Quality</CardTitle>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          <div className="flex justify-between items-center text-sm">
            <span className="text-slate-400">JOE-Ranked CSV Players</span>
            <span className="font-mono text-slate-200">{quality.totalCsvPlayers}</span>
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-slate-400">Complete Available Pool</span>
            <span className="font-mono text-slate-200">{quality.totalAvailablePlayers}</span>
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-slate-400">Set the Edge Players Appended</span>
            <span className="font-mono text-sky-400">{quality.appendedDraftIQuPlayers}</span>
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-slate-400">CSV Rows Matched to Set the Edge</span>
            <span className="font-mono text-emerald-400">{quality.matchedToDraftIQu}</span>
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-slate-400">True Projection Fallbacks</span>
            <span className="font-mono text-amber-500">{quality.fallbackProjectionCount}</span>
          </div>
          {quality.fallbackNames?.length > 0 && (
            <div className="pt-2">
              <p className="text-xs text-slate-500 mb-1">Unmatched Names (using fallback curve):</p>
              <p className="text-xs text-slate-400 leading-relaxed bg-slate-950 p-2 rounded-md border border-slate-800">
                {quality.fallbackNames.join(", ")}
              </p>
            </div>
          )}
          <div className="rounded-md border border-sky-900/40 bg-sky-950/20 p-3 text-xs leading-relaxed text-sky-200/80">
            The CSV controls JOE&apos;s exact ranked prefix only. Every Set the Edge player missing from it remains available and is appended for JOE by market ADP, then higher full-PPR projection, then stable player ID. All managers draft from this same complete pool.
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-900 border-slate-800">
        <CardHeader className="pb-3 border-b border-slate-800">
          <CardTitle className="text-base text-slate-200">Simulation Engine Caveats</CardTitle>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Equity Model</p>
            <p className="text-sm text-slate-400">{assumptions.equityModel}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Trials</p>
            <p className="text-sm text-slate-400">{assumptions.trialsNote}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">JOE Ranking &amp; Availability</p>
            <p className="text-sm text-slate-400">{assumptions.joeOrderingSource}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Opponent Behavior</p>
            <p className="text-sm text-slate-400">{assumptions.opponentOrderingSource}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Tie-Breaking</p>
            <p className="text-sm text-slate-400">{assumptions.tieBreakNote}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Full-Season Value</p>
            <p className="text-sm text-slate-400">
              Waiver-wire performance and retained-FAAB value are not simulated. Bid conclusions are draft-only model equity plus transparent break-even thresholds.
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Format</p>
            <p className="text-sm text-slate-400">14-Team, Full PPR, 15 Rounds, FAAB ${IRON_THRONE_FAAB_BUDGET}</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
