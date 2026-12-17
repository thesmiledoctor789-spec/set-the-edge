import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { customFetch, type LeagueOverview } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlayerHeadshotsQueryProvider } from "@/components/rankings/PlayerHeadshotsQueryProvider";
import { usePlayerHeadshot } from "@/components/rankings/player-headshots";

/** The few fields every league page has for a player. */
export interface LeaguePlayerRef {
  providerPlayerId?: string | null; canonicalPlayerId?: string | null;
  displayName?: string | null; position?: string | null; nflTeam?: string | null;
}

interface PlayersContext { open: (player: LeaguePlayerRef) => void; sleeper: boolean }
const Context = createContext<PlayersContext | null>(null);

/** Headshot, falling back to initials when there is no photo or it fails to load. */
export function PlayerAvatar({ player, size = 32 }: { player: LeaguePlayerRef; size?: number }) {
  const context = useContext(Context);
  const espn = usePlayerHeadshot(player.canonicalPlayerId ?? "");
  const sleeper = context?.sleeper && player.providerPlayerId && /^\d+$/.test(player.providerPlayerId)
    ? `https://sleepercdn.com/content/nfl/players/thumb/${player.providerPlayerId}.jpg` : null;
  const sources = useMemo(() => [espn, sleeper].filter((url): url is string => !!url), [espn, sleeper]);
  const [failed, setFailed] = useState(0);
  useEffect(() => setFailed(0), [sources]);
  const src = sources[failed];
  const initials = (player.displayName ?? "?").split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border/60 bg-muted text-[10px] font-bold text-muted-foreground" style={{ width: size, height: size }} aria-hidden="true">
      {src ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover object-top" onError={() => setFailed((n) => n + 1)} /> : initials}
    </span>
  );
}

/** A player's name as a button that opens his season log and value chart. Plain text outside a league page. */
export function PlayerName({ player, className = "" }: { player: LeaguePlayerRef; className?: string }) {
  const context = useContext(Context);
  const name = player.displayName || "Unknown player";
  if (!context || !player.providerPlayerId) return <span className={className}>{name}</span>;
  return (
    <button type="button" onClick={() => context.open(player)} className={`${className} text-left underline-offset-2 hover:underline focus:outline-none focus-visible:underline`} data-testid={`open-player-${player.providerPlayerId}`}>
      {name}
    </button>
  );
}

interface LogRow { week: number; teamName: string; started: boolean; points: number | null }

/** Week-by-week fantasy points in this league, from the lineups already synced. */
export function playerGameLog(overview: Pick<LeagueOverview, "matchups">, providerPlayerId: string): LogRow[] {
  const rows: LogRow[] = [];
  for (const matchup of overview.matchups ?? []) {
    for (const side of matchup.participants ?? []) {
      const line = (side.lineup ?? []).find((entry) => entry.providerPlayerId === providerPlayerId);
      if (line) rows.push({ week: matchup.week, teamName: side.teamName ?? "Unknown team", started: line.lineupStatus === "STARTER", points: line.points ?? null });
    }
  }
  return rows.sort((a, b) => a.week - b.week);
}

function ValueChart({ providerPlayerId }: { providerPlayerId: string }) {
  const [points, setPoints] = useState<Array<{ asOf: string; value: number }> | null>(null);
  useEffect(() => {
    let current = true;
    setPoints(null);
    void customFetch<{ points?: Array<{ asOf: string; value: number }> }>(`/api/players/${encodeURIComponent(providerPlayerId)}/value-history`, { method: "GET" })
      .then((body) => { if (current) setPoints(Array.isArray(body?.points) ? body.points : []); })
      .catch(() => { if (current) setPoints([]); });
    return () => { current = false; };
  }, [providerPlayerId]);
  if (!points) return <p className="py-6 text-center text-sm text-muted-foreground">Loading value history…</p>;
  if (points.length < 2) return <p className="py-6 text-center text-sm text-muted-foreground">{points.length ? `Current value ${points[0].value.toLocaleString()}. A chart appears once the value has changed.` : "No value on record for this player."}</p>;
  const data = points.map((point) => ({ ...point, label: new Date(point.asOf).toLocaleDateString(undefined, { month: "short", day: "numeric" }) }));
  return (
    <div className="h-44 w-full" data-testid="player-value-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
          <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} domain={["auto", "auto"]} width={52} />
          <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 12, fontSize: 12 }} />
          <Line type="monotone" dataKey="value" name="Value" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function PlayerDialog({ player, overview, onClose }: { player: LeaguePlayerRef; overview: LeagueOverview; onClose: () => void }) {
  const id = player.providerPlayerId ?? "";
  const log = useMemo(() => playerGameLog(overview, id), [overview, id]);
  const scored = log.filter((row) => row.points != null);
  const average = scored.length ? scored.reduce((sum, row) => sum + (row.points ?? 0), 0) / scored.length : null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[88vh] max-w-lg overflow-y-auto" data-testid="league-player-dialog">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <PlayerAvatar player={player} size={56} />
            <div className="min-w-0 text-left">
              <DialogTitle className="truncate font-display text-xl">{player.displayName || "Unknown player"}</DialogTitle>
              <DialogDescription>{[player.position, player.nflTeam, average != null ? `${average.toFixed(1)} points per week` : null].filter(Boolean).join(" · ") || "Player"}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <section>
          <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Value over time</h4>
          <ValueChart providerPlayerId={id} />
        </section>
        <section>
          <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Season game log</h4>
          {log.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">Not on a roster in this league in any synced week.</p> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground"><th className="py-1.5 font-semibold">Week</th><th className="py-1.5 font-semibold">Team</th><th className="py-1.5 font-semibold">Lineup</th><th className="py-1.5 text-right font-semibold">Points</th></tr></thead>
              <tbody className="divide-y divide-border/40">
                {log.map((row) => (
                  <tr key={`${row.week}-${row.teamName}`}>
                    <td className="py-1.5 tabular-nums text-muted-foreground">{row.week}</td>
                    <td className="max-w-[10rem] truncate py-1.5 text-foreground">{row.teamName}</td>
                    <td className="py-1.5 text-muted-foreground">{row.started ? "Started" : "Bench"}</td>
                    <td className={`py-1.5 text-right tabular-nums ${row.started ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{row.points == null ? "-" : row.points.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}

/** Wrap a league page so player names open the detail dialog and avatars can load photos. */
export function LeaguePlayers({ overview, children }: { overview: LeagueOverview; children: ReactNode }) {
  const [player, setPlayer] = useState<LeaguePlayerRef | null>(null);
  const value = useMemo(() => ({ open: setPlayer, sleeper: overview.league.provider === "sleeper" }), [overview.league.provider]);
  return (
    <Context.Provider value={value}>
      <PlayerHeadshotsQueryProvider>
        {children}
        {player && <PlayerDialog player={player} overview={overview} onClose={() => setPlayer(null)} />}
      </PlayerHeadshotsQueryProvider>
    </Context.Provider>
  );
}
