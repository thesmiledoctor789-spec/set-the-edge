import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { customFetch, type LeagueOverview } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlayerHeadshotsQueryProvider } from "@/components/rankings/PlayerHeadshotsQueryProvider";
import { usePlayerHeadshot } from "@/components/rankings/player-headshots";
import { setLeagueValues } from "./LeaguePlayerValue";

/** The few fields every league page has for a player. */
export interface LeaguePlayerRef {
  providerPlayerId?: string | null; canonicalPlayerId?: string | null;
  displayName?: string | null; position?: string | null; nflTeam?: string | null;
}

export interface AvailablePlayer { canonicalPlayerId: string; providerPlayerId: string | null; displayName: string; position: string; nflTeam: string | null; value: number; rank: string }
export interface HubValues { valuedBy: "MARKET" | "MY_RANKINGS"; values: Record<string, number>; ranks: Record<string, string>; available: Record<string, AvailablePlayer[]>; teamPhotos?: Record<string, string> }
interface PlayersContext {
  teamPhotos: Record<string, string>;
  open: (player: LeaguePlayerRef) => void; sleeper: boolean; ranks: ReadonlyMap<string, string>;
  available: Record<string, AvailablePlayer[]>;
  /** "" prices by the market; a ranking set id prices by the user's own rankings. One setting for the whole league page. */
  source: string; setSource: (rankingSetId: string) => void;
}
const Context = createContext<PlayersContext | null>(null);

/** Headshot, falling back to initials when there is no photo or it fails to load. */
export function PlayerAvatar({ player, size = 32 }: { player: LeaguePlayerRef; size?: number }) {
  const context = useContext(Context);
  const espn = usePlayerHeadshot(player.canonicalPlayerId ?? "");
  const sleeper = context?.sleeper && player.providerPlayerId && /^\d+$/.test(player.providerPlayerId)
    ? `https://sleepercdn.com/content/nfl/players/thumb/${player.providerPlayerId}.jpg` : null;
  // Team defenses show the NFL team's logo.
  const team = (player.nflTeam || player.providerPlayerId || "").toLowerCase();
  const logo = isDefense(player.position) && /^[a-z]{2,3}$/.test(team) ? `https://a.espncdn.com/i/teamlogos/nfl/500/${team === "was" ? "wsh" : team}.png` : null;
  const sources = useMemo(() => (logo ? [logo] : [espn, sleeper]).filter((url): url is string => !!url), [logo, espn, sleeper]);
  const [failed, setFailed] = useState(0);
  useEffect(() => setFailed(0), [sources]);
  const src = sources[failed];
  const initials = (player.displayName ?? "?").split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border/60 bg-muted text-[10px] font-bold text-muted-foreground" style={{ width: size, height: size }} aria-hidden="true">
      {src ? <img src={src} alt="" loading="lazy" className={logo ? "h-full w-full object-contain p-0.5" : "h-full w-full object-cover object-top"} onError={() => setFailed((n) => n + 1)} /> : initials}
    </span>
  );
}

const isDefense = (position?: string | null) => ["DEF", "DST", "D/ST"].includes((position ?? "").toUpperCase());
const TAG_COLOR: Record<string, string> = { QB: "#e8628f", RB: "#3fc3ae", WR: "#5ea9ee", TE: "#f0a55a" };

/** Positional rank on the market board, e.g. RB13, in the position's colour. Nothing when the player is unranked. */
export function RankTag({ player }: { player: LeaguePlayerRef }) {
  const label = useContext(Context)?.ranks.get(player.canonicalPlayerId ?? "");
  if (!label) return null;
  const color = TAG_COLOR[label.replace(/\d+$/, "")] ?? "#8a94a0";
  return <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#10231c]" style={{ background: color }} data-testid="rank-tag">{label}</span>;
}

/** Positional ranks from the ranked market board: canonical player id to a label such as "WR7". */
export function positionRanks(players: ReadonlyArray<{ canonicalPlayerId: string; position: string }>): Map<string, string> {
  const counts = new Map<string, number>();
  const out = new Map<string, string>();
  for (const player of players) {
    const next = (counts.get(player.position) ?? 0) + 1;
    counts.set(player.position, next);
    out.set(player.canonicalPlayerId, `${player.position}${next}`);
  }
  return out;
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

interface EspnGame { week: number; date: string; opponent: string; homeAway: string; result: string | null; stats: Record<string, number | null> | null; fantasyPoints: number | null }
type Column = [label: string, key: string];
const PASSING: Column[] = [["CMP", "completions"], ["ATT", "passingAttempts"], ["YDS", "passingYards"], ["TD", "passingTouchdowns"], ["INT", "interceptions"]];
const RUSHING: Column[] = [["ATT", "rushingAttempts"], ["YDS", "rushingYards"], ["TD", "rushingTouchdowns"]];
const RECEIVING: Column[] = [["TGT", "receivingTargets"], ["REC", "receptions"], ["YDS", "receivingYards"], ["TD", "receivingTouchdowns"]];

/** Fill the gap in a season's weeks with a bye row. */
export function withByeWeek<T extends { week: number }>(games: readonly T[]): Array<T | { week: number; bye: true }> {
  const sorted = [...games].sort((a, b) => a.week - b.week);
  const out: Array<T | { week: number; bye: true }> = [];
  sorted.forEach((game, index) => {
    const previous = sorted[index - 1];
    if (previous && game.week - previous.week === 2) out.push({ week: previous.week + 1, bye: true });
    out.push(game);
  });
  return out;
}

/** Game-by-game stat lines from ESPN, in the same layout as the rankings tool. Null while loading; false if unavailable. */
function useEspnGameLog(canonicalPlayerId: string | null | undefined, season: string, scoring: string | null | undefined): EspnGame[] | null | false {
  const [games, setGames] = useState<EspnGame[] | null | false>(null);
  useEffect(() => {
    if (!canonicalPlayerId) { setGames(false); return; }
    let current = true;
    setGames(null);
    const format = /half/i.test(scoring ?? "") ? "HALF_PPR" : /standard|non/i.test(scoring ?? "") ? "STANDARD" : "PPR";
    void customFetch<{ games?: EspnGame[] }>(`/api/players/canonical/${encodeURIComponent(canonicalPlayerId)}/game-log?season=${encodeURIComponent(season)}&scoringFormat=${format}`, { method: "GET" })
      .then((body) => { if (current) setGames(Array.isArray(body?.games) && body.games.length ? body.games : false); })
      .catch(() => { if (current) setGames(false); });
    return () => { current = false; };
  }, [canonicalPlayerId, season, scoring]);
  return games;
}

function EspnGameLog({ games, position }: { games: EspnGame[]; position: string | null | undefined }) {
  const groups: Array<[string, Column[]]> = (position ?? "").toUpperCase() === "QB" ? [["Passing", PASSING], ["Rushing", RUSHING]] : (position ?? "").toUpperCase() === "RB" ? [["Rushing", RUSHING], ["Receiving", RECEIVING]] : [["Receiving", RECEIVING], ["Rushing", RUSHING]];
  const cell = (value: number | null | undefined) => (value == null ? "-" : String(value));
  return (
    <div className="overflow-x-auto" data-testid="espn-game-log">
      <table className="w-full whitespace-nowrap text-sm">
        <thead>
          <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <th colSpan={3} />
            <th className="px-2 pb-0.5 text-right text-primary">Fantasy</th>
            {groups.map(([title, columns]) => <th key={title} colSpan={columns.length} className="border-l border-border/50 px-2 pb-0.5 text-center">{title}</th>)}
          </tr>
          <tr className="border-b border-border/60 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <th className="py-1.5 pr-2">Wk</th><th className="px-2 py-1.5">Opp</th><th className="px-2 py-1.5">Date</th><th className="px-2 py-1.5 text-right text-primary">FPTS</th>
            {groups.map(([title, columns]) => columns.map(([label], index) => <th key={`${title}-${label}`} className={`px-2 py-1.5 text-right ${index === 0 ? "border-l border-border/50" : ""}`}>{label}</th>))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/40">
          {withByeWeek(games).map((game) => "bye" in game ? (
            <tr key={`bye-${game.week}`} className="text-muted-foreground"><td className="py-1.5 pr-2 tabular-nums">{game.week}</td><td colSpan={3 + groups.reduce((sum, [, columns]) => sum + columns.length, 0)} className="px-2 py-1.5 text-xs uppercase tracking-wider">Bye</td></tr>
          ) : (
            <tr key={game.week}>
              <td className="py-1.5 pr-2 tabular-nums text-muted-foreground">{game.week}</td>
              <td className="px-2 py-1.5 font-medium text-foreground">{game.homeAway === "AWAY" ? "@" : ""}{game.opponent}{game.result ? <span className="ml-1 text-[11px] font-normal text-muted-foreground">({game.result})</span> : null}</td>
              <td className="px-2 py-1.5 text-muted-foreground">{new Date(game.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</td>
              <td className="px-2 py-1.5 text-right font-bold tabular-nums text-primary">{game.fantasyPoints == null ? "-" : game.fantasyPoints.toFixed(1)}</td>
              {groups.map(([title, columns]) => columns.map(([, key], index) => <td key={`${title}-${key}`} className={`px-2 py-1.5 text-right tabular-nums text-foreground ${index === 0 ? "border-l border-border/50" : ""}`}>{cell(game.stats?.[key])}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlayerDialog({ player, overview, onClose }: { player: LeaguePlayerRef; overview: LeagueOverview; onClose: () => void }) {
  const id = player.providerPlayerId ?? "";
  const log = useMemo(() => playerGameLog(overview, id), [overview, id]);
  const scored = log.filter((row) => row.points != null);
  const average = scored.length ? scored.reduce((sum, row) => sum + (row.points ?? 0), 0) / scored.length : null;
  const espn = useEspnGameLog(player.canonicalPlayerId, String(overview.league.season), overview.league.settings?.scoringFormat);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto" data-testid="league-player-dialog">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <PlayerAvatar player={player} size={76} />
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
          {espn === null ? <p className="py-4 text-center text-sm text-muted-foreground">Loading game log…</p> : espn ? <EspnGameLog games={espn} position={player.position} /> : log.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">No games on record for this player.</p> : (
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
export function LeaguePlayers({ overview, hub, source, onSourceChange, children }: { overview: LeagueOverview; hub: HubValues | null; source: string; onSourceChange: (rankingSetId: string) => void; children: ReactNode }) {
  const [player, setPlayer] = useState<LeaguePlayerRef | null>(null);
  const ranks = useMemo(() => new Map(Object.entries(hub?.ranks ?? {})), [hub]);
  const value = useMemo(() => ({ open: setPlayer, sleeper: overview.league.provider === "sleeper", ranks, available: hub?.available ?? {}, teamPhotos: hub?.teamPhotos ?? {}, source, setSource: onSourceChange }),
    [overview.league.provider, ranks, hub, source, onSourceChange]);
  return (
    <Context.Provider value={value}>
      <PlayerHeadshotsQueryProvider>
        {children}
        {player && <PlayerDialog player={player} overview={overview} onClose={() => setPlayer(null)} />}
      </PlayerHeadshotsQueryProvider>
    </Context.Provider>
  );
}

/** Fetch the league's values and make them the values every league component shows. */
export function useLeagueHubValues(leagueId: string | undefined, enabled: boolean): { hub: HubValues | null; source: string; setSource: (id: string) => void } {
  const [source, setSource] = useState("");
  const [state, setState] = useState<{ key: string; hub: HubValues } | null>(null);
  const key = `${leagueId}|${source}`;
  useEffect(() => {
    if (!leagueId || !enabled) return;
    let current = true;
    void customFetch<HubValues>(`/api/leagues/${encodeURIComponent(leagueId)}/values${source ? `?rankingSetId=${encodeURIComponent(source)}` : ""}`, { method: "GET" })
      .then((hub) => { if (current && hub && typeof hub.values === "object") setState({ key, hub }); })
      .catch(() => { if (current && source) setSource(""); });
    return () => { current = false; };
  }, [leagueId, enabled, source, key]);
  const hub = state && state.key.startsWith(`${leagueId}|`) ? state.hub : null;
  // Set during render so every child reads the same values on this pass.
  setLeagueValues(hub ? new Map(Object.entries(hub.values)) : null);
  useEffect(() => () => setLeagueValues(null), []);
  return { hub, source, setSource };
}

/** The Market / My rankings switch and the unrostered players, for components inside a league page. */
export function useLeagueSource(): { source: string; setSource: (id: string) => void; available: Record<string, AvailablePlayer[]>; stamp: unknown } {
  const context = useContext(Context);
  // stamp changes whenever the values change, for memoised totals that read them.
  return { source: context?.source ?? "", setSource: context?.setSource ?? (() => undefined), available: context?.available ?? {}, stamp: context?.ranks };
}

/** A league team's photo, or its initial when there is none. */
export function TeamAvatar({ teamId, name, size = 32 }: { teamId: string | null | undefined; name: string; size?: number }) {
  const src = useContext(Context)?.teamPhotos[teamId ?? ""];
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border/60 bg-muted text-xs font-bold text-muted-foreground" style={{ width: size, height: size }} aria-hidden="true">
      {src && !failed ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(true)} /> : (name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}
