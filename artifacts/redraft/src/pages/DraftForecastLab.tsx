// Draft Forecast Lab — developer-only page for the DraftForecastEngine.
// Builds a draft state (advanced to a chosen user pick via the Simulation
// Engine), runs a forecast, and displays player/position/team forecasts.
import { useMemo, useState } from "react";
import { CloudSun, Download, Loader2 } from "lucide-react";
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
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from "recharts";
import {
  League,
  defaultLeague,
  leagueFormSchema,
  leagueSizes,
} from "@/lib/league";
import { ADP_PROVIDERS, getProvider } from "@/lib/simlab/adpProviders";
import { mulberry32 } from "@/lib/simlab/simulationAnalyticsService";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import { simulateNextPick } from "@/lib/simulation/simulationEngine";
import {
  DRAFT_FORECAST_ENGINE_VERSION,
  FORECAST_SIMULATION_COUNTS,
  forecastNextPick,
} from "@/lib/forecast/draftForecastEngine";
import type { Forecast, PlayerForecast } from "@/lib/forecast/forecastModels";
import { toCsv, downloadCsv } from "@/lib/simlab/csvExport";

const SCORING_OPTIONS = ["Standard", "Half PPR", "Full PPR"] as const;

function fmt(n: number | null | undefined, digits = 1): string {
  return n === null || n === undefined ? "—" : n.toFixed(digits);
}

export default function DraftForecastLab() {
  const [simulations, setSimulations] = useState("1000");
  const [leagueSize, setLeagueSize] = useState("12");
  const [scoring, setScoring] =
    useState<(typeof SCORING_OPTIONS)[number]>("Half PPR");
  const [draftSlot, setDraftSlot] = useState("5");
  const [userPickNumber, setUserPickNumber] = useState("3");
  const [seedInput, setSeedInput] = useState("");
  const [providerId, setProviderId] = useState("draftiqu-mock");

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerForecast | null>(
    null,
  );

  const sizeNum = Math.max(8, Math.min(16, parseInt(leagueSize, 10) || 12));
  const slotNum = Math.max(1, Math.min(sizeNum, parseInt(draftSlot, 10) || 1));

  const handleRun = async () => {
    setError(null);
    setSelectedPlayer(null);
    const simCount = parseInt(simulations, 10) || 1000;
    try {
      const league: League = leagueFormSchema.parse({
        ...defaultLeague,
        name: "Draft Forecast Lab",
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

      // Build the "current" draft state: advance with the Simulation Engine
      // until the user's Nth pick is on the clock.
      const targetUserPick = Math.max(1, parseInt(userPickNumber, 10) || 1);
      const rng = mulberry32((seed ^ 0x5f3759df) | 0);
      let draft = createDraft(league, pool, { userDraftSlot: slotNum });
      let userPicksReached = 0;
      while (!draft.draftComplete && draft.availablePlayers.length > 0) {
        const userTeam = draft.teams.find((t) => t.isUserTeam)!;
        if (draft.currentTeamOnClock === userTeam.id) {
          userPicksReached++;
          if (userPicksReached >= targetUserPick) break;
        }
        draft = draftPlayer(draft, simulateNextPick(draft, { rng }).playerId);
      }
      if (draft.draftComplete) {
        setError("Draft completed before reaching that user pick.");
        return;
      }

      setRunning(true);
      setProgress(0);
      const result = await forecastNextPick(draft, simCount, {
        seed,
        onProgress: (done, total) =>
          setProgress(Math.round((done / total) * 100)),
      });
      setForecast(result);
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
            <CloudSun className="h-4 w-4" />
            <span className="truncate text-sm font-semibold">Draft Forecast Lab</span>
            <Badge variant="outline">Developer Tool</Badge>
            <span className="hidden text-xs xl:inline">
              DraftForecastEngine v{DRAFT_FORECAST_ENGINE_VERSION}
            </span>
          </div>
        </div>
      </BrandHeader>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Simulation Controls</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-7">
              <div className="space-y-1.5">
                <Label htmlFor="fc-sims">Simulation Count</Label>
                <Select value={simulations} onValueChange={setSimulations}>
                  <SelectTrigger id="fc-sims" data-testid="select-fc-sims">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FORECAST_SIMULATION_COUNTS.map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n.toLocaleString()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fc-size">League Size</Label>
                <Select value={leagueSize} onValueChange={setLeagueSize}>
                  <SelectTrigger id="fc-size" data-testid="select-fc-size">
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
                <Label htmlFor="fc-scoring">Scoring</Label>
                <Select
                  value={scoring}
                  onValueChange={(v) =>
                    setScoring(v as (typeof SCORING_OPTIONS)[number])
                  }
                >
                  <SelectTrigger id="fc-scoring" data-testid="select-fc-scoring">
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
                <Label htmlFor="fc-slot">Draft Position</Label>
                <Select value={draftSlot} onValueChange={setDraftSlot}>
                  <SelectTrigger id="fc-slot" data-testid="select-fc-slot">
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
                <Label htmlFor="fc-userpick">Forecast at User Pick #</Label>
                <Input
                  id="fc-userpick"
                  value={userPickNumber}
                  onChange={(e) => setUserPickNumber(e.target.value)}
                  data-testid="input-fc-userpick"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fc-seed">Random Seed (optional)</Label>
                <Input
                  id="fc-seed"
                  placeholder="Random"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  data-testid="input-fc-seed"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fc-provider">ADP Source</Label>
                <Select value={providerId} onValueChange={setProviderId}>
                  <SelectTrigger id="fc-provider" data-testid="select-fc-provider">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ADP_PROVIDERS.map((p) => (
                      <SelectItem key={p.id} value={p.id} disabled={!p.available}>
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
                data-testid="button-run-forecast"
              >
                {running ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Forecasting… {progress}%
                  </>
                ) : (
                  "Run Forecast"
                )}
              </Button>
              {forecast && !running && (
                <span
                  className="text-sm text-muted-foreground"
                  data-testid="forecast-summary"
                >
                  {forecast.simulations.toLocaleString()} simulations · from
                  pick {forecast.fromOverallPick} to{" "}
                  {forecast.userNextOverallPick ?? "draft end"} (
                  {forecast.windowSize} picks) · seed {forecast.seed}
                  {forecast.userProxyPickIncluded &&
                    " · user's current pick simulated as market proxy"}
                </span>
              )}
              {error && (
                <span className="text-sm text-destructive">{error}</span>
              )}
            </div>
          </CardContent>
        </Card>

        {forecast && (
          <Tabs defaultValue="players">
            <TabsList className="flex-wrap">
              <TabsTrigger value="players" data-testid="tab-fc-players">
                Player Forecasts
              </TabsTrigger>
              <TabsTrigger value="positions" data-testid="tab-fc-positions">
                Position Forecasts
              </TabsTrigger>
              <TabsTrigger value="teams" data-testid="tab-fc-teams">
                Team Forecasts
              </TabsTrigger>
            </TabsList>
            <TabsContent value="players">
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <PlayerForecastTable
                    forecast={forecast}
                    onSelect={setSelectedPlayer}
                    selectedId={selectedPlayer?.playerId ?? null}
                  />
                </div>
                <PlayerDetail player={selectedPlayer} />
              </div>
            </TabsContent>
            <TabsContent value="positions">
              <PositionForecastView forecast={forecast} />
            </TabsContent>
            <TabsContent value="teams">
              <TeamForecastView forecast={forecast} />
            </TabsContent>
          </Tabs>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- Players

type SortKey =
  | "adp"
  | "chanceAvailable"
  | "avgPick"
  | "diffFromAdp"
  | "stdDev"
  | "name"
  | "position";

function PlayerForecastTable({
  forecast,
  onSelect,
  selectedId,
}: {
  forecast: Forecast;
  onSelect: (p: PlayerForecast) => void;
  selectedId: string | null;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("adp");
  const [asc, setAsc] = useState(true);

  const rows = useMemo(() => {
    const sorted = [...forecast.players];
    sorted.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      // Null values (never drafted) always sort last, in either direction.
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === "string" || typeof bv === "string") {
        return asc
          ? String(av).localeCompare(String(bv))
          : String(bv).localeCompare(String(av));
      }
      return asc ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });
    return sorted.slice(0, 80);
  }, [forecast.players, sortKey, asc]);

  const toggle = (key: SortKey) => {
    if (key === sortKey) setAsc(!asc);
    else {
      setSortKey(key);
      setAsc(true);
    }
  };

  const exportCsv = () => {
    downloadCsv(
      "player-forecasts.csv",
      toCsv(
        [
          "Player",
          "Position",
          "Market ADP",
          "Chance Available %",
          "Avg Simulated Pick",
          "Diff From ADP",
          "Std Dev",
          "Times Drafted",
          "Times Available",
        ],
        forecast.players.map((p) => [
          p.name,
          p.position,
          p.adp,
          p.availabilityPct.toFixed(1),
          fmt(p.avgPick, 2),
          fmt(p.diffFromAdp, 2),
          fmt(p.stdDev, 2),
          p.timesDrafted,
          p.timesAvailable,
        ]),
      ),
    );
  };

  const header = (label: string, key: SortKey) => (
    <TableHead
      className="cursor-pointer select-none whitespace-nowrap"
      onClick={() => toggle(key)}
      data-testid={`fc-sort-${key}`}
    >
      {label}
      {sortKey === key ? (asc ? " ↑" : " ↓") : ""}
    </TableHead>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">
          Player Forecasts (top 80 by current sort)
        </CardTitle>
        <Button
          variant="outline"
          size="sm"
          onClick={exportCsv}
          data-testid="export-forecast"
        >
          <Download className="mr-1 h-3.5 w-3.5" /> CSV
        </Button>
      </CardHeader>
      <CardContent>
        <div className="max-h-[520px] overflow-auto">
          <Table data-testid="forecast-table">
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                {header("Player", "name")}
                {header("Pos", "position")}
                {header("Market ADP", "adp")}
                {header("Chance Available", "chanceAvailable")}
                {header("Avg Sim Pick", "avgPick")}
                {header("Diff From ADP", "diffFromAdp")}
                {header("Std Dev", "stdDev")}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow
                  key={p.playerId}
                  onClick={() => onSelect(p)}
                  className={`cursor-pointer text-xs ${
                    selectedId === p.playerId ? "bg-muted/60" : ""
                  }`}
                  data-testid={`fc-row-${p.playerId}`}
                >
                  <TableCell className="font-semibold">{p.name}</TableCell>
                  <TableCell>{p.position}</TableCell>
                  <TableCell className="font-mono">
                    {p.adp.toFixed(1)}
                  </TableCell>
                  <TableCell className="font-mono">
                    {p.availabilityPct.toFixed(0)}%
                  </TableCell>
                  <TableCell className="font-mono">
                    {fmt(p.avgPick, 1)}
                  </TableCell>
                  <TableCell
                    className={`font-mono ${
                      (p.diffFromAdp ?? 0) < -1
                        ? "text-destructive"
                        : (p.diffFromAdp ?? 0) > 1
                          ? "text-success"
                          : "text-muted-foreground"
                    }`}
                  >
                    {fmt(p.diffFromAdp, 1)}
                  </TableCell>
                  <TableCell className="font-mono">
                    {fmt(p.stdDev, 1)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

function PlayerDetail({ player }: { player: PlayerForecast | null }) {
  if (!player) {
    return (
      <Card>
        <CardContent className="flex h-full min-h-[240px] items-center justify-center text-sm text-muted-foreground">
          Click a player to see their forecast detail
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
  return (
    <Card data-testid="player-detail">
      <CardHeader>
        <CardTitle className="text-base">
          {player.name}{" "}
          <span className="text-muted-foreground">{player.position}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {stat("Market ADP", player.adp.toFixed(1))}
        {stat("Average Simulated Pick", fmt(player.avgPick, 1))}
        {stat("Availability", `${player.availabilityPct.toFixed(0)}%`)}
        {stat(
          "Chance Drafted Before Your Pick",
          `${(player.chanceDraftedBeforeUserPick * 100).toFixed(0)}%`,
        )}
        {stat("Earliest Pick", fmt(player.earliestPick, 0))}
        {stat("Latest Pick", fmt(player.latestPick, 0))}
        {stat("Std Dev", fmt(player.stdDev, 2))}
        {player.pickDistribution.length > 0 && (
          <div className="h-44">
            <p className="mb-1 text-xs text-muted-foreground">
              Simulated draft position histogram (% of simulations)
            </p>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={player.pickDistribution}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="pick" fontSize={10} />
                <YAxis fontSize={10} />
                <RechartsTooltip
                  formatter={(v: number) => `${v.toFixed(1)}%`}
                />
                <Bar dataKey="pct" name="% of sims" fill="#2563eb" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// -------------------------------------------------------------- Positions

function PositionForecastView({ forecast }: { forecast: Forecast }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Position outlook at your next pick
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table data-testid="position-forecast-table">
          <TableHeader>
            <TableRow>
              <TableHead>Position</TableHead>
              <TableHead className="text-right">Expected Remaining</TableHead>
              <TableHead className="text-right">
                Expected Remaining (Top 120 ADP)
              </TableHead>
              <TableHead className="text-right">
                Avg Drafted In Window
              </TableHead>
              <TableHead className="text-right">Avg Longest Run</TableHead>
              <TableHead className="text-right">Run Volatility</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {forecast.positions.map((p) => (
              <TableRow key={p.position} data-testid={`fc-pos-${p.position}`}>
                <TableCell className="font-semibold">{p.position}</TableCell>
                <TableCell className="text-right font-mono">
                  {p.expectedRemaining.toFixed(1)}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {p.expectedRemainingTop120.toFixed(1)}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {p.avgDraftedInWindow.toFixed(2)}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {p.avgLongestRun.toFixed(2)}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {p.runVolatility.toFixed(2)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------ Teams

function TeamForecastView({ forecast }: { forecast: Forecast }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Average opponent roster construction at your next pick
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table data-testid="team-forecast-table">
          <TableHeader>
            <TableRow>
              <TableHead>Team</TableHead>
              <TableHead className="text-right">Slot</TableHead>
              <TableHead className="text-right">QB</TableHead>
              <TableHead className="text-right">RB</TableHead>
              <TableHead className="text-right">WR</TableHead>
              <TableHead className="text-right">TE</TableHead>
              <TableHead>Most Common Construction</TableHead>
              <TableHead className="text-right">Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {forecast.teams.map((t) => (
              <TableRow
                key={t.teamId}
                className={t.isUserTeam ? "bg-muted/40" : ""}
                data-testid={`fc-team-${t.draftSlot}`}
              >
                <TableCell className="font-semibold">
                  {t.teamName}
                  {t.isUserTeam && (
                    <Badge variant="outline" className="ml-2">
                      You
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {t.draftSlot}
                </TableCell>
                {(["QB", "RB", "WR", "TE"] as const).map((pos) => (
                  <TableCell key={pos} className="text-right font-mono">
                    {(t.avgCounts[pos] ?? 0).toFixed(1)}
                  </TableCell>
                ))}
                <TableCell className="font-mono text-xs">
                  {t.mostCommonConstruction}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {(t.constructionShare * 100).toFixed(0)}%
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
