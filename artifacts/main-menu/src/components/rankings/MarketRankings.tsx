import { useMemo, useState } from "react";
import { useGetRankingsBaseline, type RankingScoringFormat } from "@workspace/api-client-react";
import { AlertCircle, Search } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PlayerHeadshot } from "./PlayerHeadshot";
import { PlayerHeadshotsQueryProvider } from "./PlayerHeadshotsQueryProvider";
import { getPositionColorClass } from "./PlayerRow";

const FORMATS: { id: RankingScoringFormat; label: string }[] = [
  { id: "PPR", label: "Full PPR" },
  { id: "HALF_PPR", label: "Half PPR" },
  { id: "STANDARD", label: "Standard" },
];
const POSITIONS = ["ALL", "QB", "RB", "WR", "TE"] as const;

/** Read-only Set the Edge Market Rankings (Stats Guy market source). Free for all signed-in users. */
export function MarketRankings() {
  const [scoringFormat, setScoringFormat] = useState<RankingScoringFormat>("PPR");
  const [position, setPosition] = useState<(typeof POSITIONS)[number]>("ALL");
  const [search, setSearch] = useState("");
  const { data, isLoading, isError, refetch } = useGetRankingsBaseline({ mode: "DRAFT", scoringFormat });

  const players = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = data?.players ?? [];
    const posCounts: Record<string, number> = {};
    return all
      .map(p => ({ ...p, posRank: (posCounts[p.position] = (posCounts[p.position] ?? 0) + 1) }))
      .filter(p => (position === "ALL" || p.position === position) && (!q || p.playerName.toLowerCase().includes(q)));
  }, [data, position, search]);

  const asOf = data?.baseline?.sourceAsOf ? new Date(data.baseline.sourceAsOf).toLocaleDateString() : null;

  return (
    <div data-testid="market-rankings" className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/50 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Scoring format">
          {FORMATS.map(f => (
            <Button key={f.id} size="sm" variant={scoringFormat === f.id ? "default" : "ghost"} aria-pressed={scoringFormat === f.id} onClick={() => setScoringFormat(f.id)}>
              {f.label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1" role="group" aria-label="Position filter">
            {POSITIONS.map(p => (
              <Button key={p} size="sm" variant={position === p ? "secondary" : "ghost"} aria-pressed={position === p} onClick={() => setPosition(p)}>
                {p}
              </Button>
            ))}
          </div>
          <div className="relative w-full sm:w-48">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input aria-label="Search players" placeholder="Search players" value={search} onChange={e => setSearch(e.target.value)} className="pl-8" />
          </div>
        </div>
      </div>

      <div className="text-xs text-muted-foreground">
        <p>Source: Stats Guy market{asOf ? ` · updated ${asOf}` : ""}{data?.status === "STALE" ? " · refresh pending" : ""}</p>
        <p>All scoring selections currently use the same 1QB redraft market; PPR settings do not change these rankings.</p>
      </div>

      {isError && data && <p role="alert" className="text-xs text-warning">Could not refresh StatsGuy market rankings. Showing the last successful snapshot.</p>}
      {isLoading && !data ? (
        <div className="space-y-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-12 w-full rounded-lg" />)}</div>
      ) : isError && !data ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Market rankings unavailable</AlertTitle>
          <AlertDescription className="mt-2 flex flex-col gap-2">
            <p>We couldn't load the Set the Edge market right now.</p>
            <div><Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button></div>
          </AlertDescription>
        </Alert>
      ) : data?.status === "NOT_READY" || !data?.players.length ? (
        <div className="rounded-xl border border-dashed border-border/60 p-10 text-center text-sm text-muted-foreground">
          The market snapshot for this format isn't ready yet. Check back shortly.
        </div>
      ) : (
        <PlayerHeadshotsQueryProvider>
          <ol className="overflow-hidden rounded-xl border border-border/50 bg-card/40" aria-label="Market rankings">
            {players.map(p => (
              <li key={p.canonicalPlayerId} className="flex min-w-0 items-center gap-2 border-b border-border/30 px-2 py-2.5 last:border-0 sm:gap-3 sm:px-4">
                <span className="w-7 shrink-0 text-right font-mono text-sm tabular-nums text-muted-foreground sm:w-8">{p.rank}</span>
                <PlayerHeadshot canonicalPlayerId={p.canonicalPlayerId} playerName={p.playerName} />
                <span className={`w-12 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-bold ${getPositionColorClass(p.position)}`}>{p.position}{p.posRank}</span>
                <span className="min-w-0 flex-1 truncate font-medium" title={p.playerName}>{p.playerName}</span>
                <span className="w-8 shrink-0 truncate text-xs text-muted-foreground sm:w-10">{p.team ?? "FA"}</span>
              </li>
            ))}
            {players.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">No players match your filters.</li>}
          </ol>
        </PlayerHeadshotsQueryProvider>
      )}
    </div>
  );
}
