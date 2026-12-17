import { Fragment, useMemo, useRef, useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import { downloadCharts } from "./chart-download";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { LeagueOverview } from "@workspace/api-client-react";
import { money, playerValue } from "./LeaguePlayerValue";
import { PlayerAvatar, PlayerName, RankTag, useLeagueSource } from "./LeaguePlayers";
import { Panel, PillSelect, YouBadge, selectedTeamIdOf } from "./LeagueUi";
import { POSITION_COLOR, POSITION_COLOR_LIGHT, VALUE_POSITIONS, powerRankingsByWeek, rankTone, standingsByWeek, teamValues, type TeamValue, type ValuePosition } from "./teamValues";

const AXIS = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };
const TOOLTIP = { background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 12, fontSize: 12 };
const TONE = { good: "bg-emerald-500/15 text-emerald-700", mid: "bg-muted text-muted-foreground", bad: "bg-rose-500/15 text-rose-700" } as const;
const short = (name: string) => (name.length > 16 ? `${name.slice(0, 15)}…` : name);

/** Stacked bars: every team's roster value by position. */
export function TeamValueBars({ overview }: { overview: LeagueOverview }) {
  const { stamp } = useLeagueSource();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const teams = useMemo(() => teamValues(overview), [overview, stamp]);
  if (!teams.some((team) => team.total > 0)) return null;
  const data = teams.map((team) => ({ name: short(team.name), ...team.byPosition }));
  return (
    <Panel className="p-5 sm:p-6">
      <h3 className="font-display text-lg font-bold text-foreground">Roster value</h3>
      <div data-testid="team-value-bars" style={{ height: Math.max(220, teams.length * 30 + 50) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 8, right: 12, bottom: 0, left: 8 }} barCategoryGap={6}>
            <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(value: number) => (value >= 1000 ? `${Math.round(value / 1000)}k` : String(value))} />
            <YAxis type="category" dataKey="name" tick={AXIS} tickLine={false} axisLine={false} width={118} interval={0} />
            <Tooltip contentStyle={TOOLTIP} formatter={(value: number) => Math.round(value).toLocaleString()} cursor={{ fill: "hsl(var(--muted) / 0.4)" }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            {VALUE_POSITIONS.map((position) => <Bar key={position} dataKey={position} stackId="value" fill={POSITION_COLOR[position]} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}

function RosterByPosition({ team }: { team: TeamValue }) {
  return (
    <div className="sticky left-0 grid max-w-[calc(100vw-4.5rem)] gap-3 sm:grid-cols-2 lg:max-w-none lg:grid-cols-4" data-testid={`team-roster-${team.teamId}`}>
      {VALUE_POSITIONS.map((position) => (
        <div key={position} className="rounded-xl border border-border/60 bg-card p-3">
          <div className="mb-2 flex items-baseline justify-between">
            <span className="font-display text-sm font-bold text-foreground">{position}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{money(team.byPosition[position])} · #{team.positionRank[position]}</span>
          </div>
          <ul className="space-y-1.5">
            {team.players[position].length === 0 && <li className="text-xs text-muted-foreground">None</li>}
            {team.players[position].map((player) => (
              <li key={player.id} className="flex items-center gap-2 text-sm">
                <PlayerAvatar player={player} size={24} />
                <PlayerName player={player} className="min-w-0 flex-1 truncate text-foreground" />
                <RankTag player={player} /><span className="w-12 shrink-0 text-right tabular-nums text-muted-foreground">{money(playerValue(player))}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

const fileSlug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "league";

function DownloadButton({ label, onClick }: { label: string; onClick: () => void | Promise<void> }) {
  return (
    <button type="button" aria-label={label} title="Download image" onClick={() => void onClick()} data-testid="download-chart"
      className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <Download className="h-4 w-4" />
    </button>
  );
}

/** One row per team: total value and where each position group ranks. Rows open to show the roster. */
export function TeamValueTable({ overview }: { overview: LeagueOverview }) {
  const { stamp } = useLeagueSource();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const teams = useMemo(() => teamValues(overview), [overview, stamp]);
  const mine = selectedTeamIdOf(overview);
  const [open, setOpen] = useState<string | null>(null);
  if (!teams.length) return null;
  return (
    <Panel className="overflow-hidden">
      <div className="overflow-x-auto">
        <table aria-label="Team values" className="w-full whitespace-nowrap text-sm" data-testid="team-value-table">
          <thead>
            <tr className="border-b border-border/60 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-3">Team</th><th className="px-3 py-3 text-right">Total value</th><th className="px-3 py-3 text-right">Starters</th><th className="px-3 py-3 text-right">Bench</th>
              {VALUE_POSITIONS.map((position) => <th key={position} className="px-3 py-3 text-center">{position}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {teams.map((team) => (
              <Fragment key={team.teamId}>
                <tr className={team.teamId === mine ? "bg-primary/[0.06]" : "hover:bg-muted/20"}>
                  <td className="px-4 py-2.5">
                    <button type="button" aria-expanded={open === team.teamId} onClick={() => setOpen(open === team.teamId ? null : team.teamId)} className="flex items-center gap-2 text-left font-semibold text-foreground" data-testid={`toggle-team-${team.teamId}`}>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open === team.teamId ? "" : "-rotate-90"}`} />
                      <span className="w-5 text-xs tabular-nums text-muted-foreground">{team.rank}</span>
                      <span className="max-w-[12rem] truncate">{team.name}</span>
                      {team.teamId === mine && <YouBadge />}
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-foreground">{money(team.total)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{money(team.starters)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{money(team.bench)}</td>
                  {VALUE_POSITIONS.map((position) => (
                    <td key={position} className="px-3 py-2.5 text-center">
                      <span className={`inline-flex min-w-[2rem] justify-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${TONE[rankTone(team.positionRank[position], teams.length)]}`}>{team.positionRank[position]}</span>
                    </td>
                  ))}
                </tr>
                {open === team.teamId && <tr><td colSpan={8} className="whitespace-normal bg-muted/20 px-4 py-4"><RosterByPosition team={team} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** A team's roster by position, for use inside another table's expanded row. */
export function TeamRosterBreakdown({ overview, teamId }: { overview: LeagueOverview; teamId: string }) {
  const { stamp } = useLeagueSource();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const team = useMemo(() => teamValues(overview).find((candidate) => candidate.teamId === teamId), [overview, teamId, stamp]);
  return team ? <RosterByPosition team={team} /> : null;
}

const LINE_COLORS = ["#1f5c4a", "#c8551f", "#2563eb", "#9333ea", "#0891b2", "#ca8a04", "#be123c", "#4d7c0f", "#7c3aed", "#0f766e", "#b45309", "#475569", "#db2777", "#059669"];

/** Standings place after each week. Pass teamIds to show only those teams. */
export function RankOverTime({ overview, teamIds, mode = "standings", title = mode === "power" ? "Power rankings by week" : "Standings by week" }: { overview: LeagueOverview; teamIds?: string[]; mode?: "standings" | "power"; title?: string }) {
  const { stamp } = useLeagueSource();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const weeks = useMemo(() => (mode === "power" ? powerRankingsByWeek(overview) : standingsByWeek(overview)), [overview, mode, stamp]);
  const chartRef = useRef<HTMLDivElement>(null);
  const mine = selectedTeamIdOf(overview);
  const [focus, setFocus] = useState<string | null>(null);
  if (weeks.length < 2) return null;
  const teams = overview.teams.filter((team) => weeks[0].ranks[team.id] != null && (!teamIds || teamIds.includes(team.id)));
  const data = weeks.map((week) => ({ week: `Wk ${week.week}`, ...Object.fromEntries(teams.map((team) => [team.id, week.ranks[team.id]])) }));
  const highlighted = focus ?? (teamIds ? null : mine);
  return (
    <Panel className="p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-lg font-bold text-foreground">{title}</h3>
        <DownloadButton label={`Download ${title.toLowerCase()}`} onClick={() => downloadCharts({ title, subtitle: overview.league.name, parts: [{ element: chartRef.current }],
          legend: teams.map((team, index) => ({ label: team.name, color: LINE_COLORS[index % LINE_COLORS.length] })), fileName: `${fileSlug(overview.league.name)}-${mode === "power" ? "power-rankings" : "standings"}-by-week.png` })} />
      </div>
      <div className="h-72" data-testid="rank-over-time" ref={chartRef}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: -18 }}>
            <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="week" tick={AXIS} tickLine={false} axisLine={false} />
            <YAxis reversed allowDecimals={false} domain={[1, overview.teams.length]} tickCount={Math.min(overview.teams.length, 12)} tick={AXIS} tickLine={false} axisLine={false} />
            <Tooltip contentStyle={TOOLTIP} itemSorter={(item) => Number(item.value)} />
            {teams.map((team, index) => {
              const on = !highlighted || highlighted === team.id;
              return <Line key={team.id} type="linear" dataKey={team.id} name={team.name} stroke={LINE_COLORS[index % LINE_COLORS.length]} strokeWidth={highlighted === team.id ? 3.5 : 2} strokeOpacity={on ? 1 : 0.18} dot={on ? { r: 2.5 } : false} isAnimationActive={false} />;
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {teams.map((team, index) => (
          <button key={team.id} type="button" aria-pressed={highlighted === team.id} onClick={() => setFocus(focus === team.id ? null : team.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${highlighted === team.id ? "border-primary bg-primary/10 font-semibold text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: LINE_COLORS[index % LINE_COLORS.length] }} />{short(team.name)}
          </button>
        ))}
      </div>
    </Panel>
  );
}

/** Two teams side by side: value by position, starters and bench, standings by week, and both rosters. */
export function TeamComparison({ overview }: { overview: LeagueOverview }) {
  const { stamp } = useLeagueSource();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const teams = useMemo(() => teamValues(overview), [overview, stamp]);
  const mine = selectedTeamIdOf(overview);
  const [a, setA] = useState(() => teams.find((team) => team.teamId === mine)?.teamId ?? teams[0]?.teamId ?? "");
  const [b, setB] = useState(() => teams.find((team) => team.teamId !== (teams.find((t) => t.teamId === mine)?.teamId ?? teams[0]?.teamId))?.teamId ?? "");
  const [left, right] = [teams.find((team) => team.teamId === a), teams.find((team) => team.teamId === b)];
  if (teams.length < 2) return null;
  const options = teams.map((team) => <option key={team.teamId} value={team.teamId}>{team.name}</option>);
  const positions = left && right ? VALUE_POSITIONS.map((position) => ({ name: position, a: Math.round(left.byPosition[position]), b: Math.round(right.byPosition[position]) })) : [];
  const split = left && right ? [{ name: "Starters", a: Math.round(left.starters), b: Math.round(right.starters) }, { name: "Bench", a: Math.round(left.bench), b: Math.round(right.bench) }] : [];
  const positionsRef = useRef<HTMLDivElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const chart = (data: Array<{ name: string; a: number; b: number }>, testId: string, byPosition = false) => (
    <div className="h-56" data-testid={testId} ref={byPosition ? positionsRef : splitRef}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(value: number) => (value >= 1000 ? `${Math.round(value / 1000)}k` : String(value))} />
          <Tooltip contentStyle={TOOLTIP} formatter={(value: number) => value.toLocaleString()} cursor={{ fill: "hsl(var(--muted) / 0.4)" }} />
          <Bar dataKey="a" name={left?.name} fill={LINE_COLORS[0]} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {byPosition && data.map((row) => <Cell key={row.name} fill={POSITION_COLOR[row.name as ValuePosition]} />)}
          </Bar>
          <Bar dataKey="b" name={right?.name} fill="#9cc7b8" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {byPosition && data.map((row) => <Cell key={row.name} fill={POSITION_COLOR_LIGHT[row.name as ValuePosition]} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
  return (
    <div className="space-y-4" data-testid="team-comparison">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-xl font-bold text-foreground">Compare teams</h3>
        <div className="flex flex-wrap items-center gap-2">
          {left && right && <DownloadButton label="Download team comparison" onClick={() => downloadCharts({ title: `${left.name} vs ${right.name}`, subtitle: overview.league.name,
            parts: [{ element: positionsRef.current, heading: "Value by position" }, { element: splitRef.current, heading: "Starters and bench" }],
            legend: [{ label: `${left.name} (full colour)`, color: LINE_COLORS[0] }, { label: `${right.name} (lighter)`, color: "#9cc7b8" }], fileName: `${fileSlug(overview.league.name)}-team-comparison.png` })} />}
          <PillSelect label="First team" value={a} onChange={setA} testId="compare-a">{options}</PillSelect>
          <span className="text-xs text-muted-foreground">vs</span>
          <PillSelect label="Second team" value={b} onChange={setB} testId="compare-b">{options}</PillSelect>
        </div>
      </div>
      {left && right && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {[left, right].map((team, index) => (
              <Panel key={team.teamId} className="p-4">
                <p className="flex items-center gap-2 font-display text-lg font-bold text-foreground"><span className="h-2.5 w-2.5 rounded-full" style={{ background: LINE_COLORS[index] }} /><span className="truncate">{team.name}</span></p>
                <p className="mt-1 text-sm text-muted-foreground">#{team.rank} in roster value · {money(team.total)}</p>
                <p className="mt-1 text-xs text-muted-foreground">{VALUE_POSITIONS.map((position) => `${position} #${team.positionRank[position]}`).join(" · ")}</p>
              </Panel>
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Panel className="p-5"><h4 className="mb-1 text-sm font-semibold text-foreground">Value by position</h4>{chart(positions, "compare-positions", true)}<p className="mt-1 text-center text-xs text-muted-foreground">{left.name} in full colour, {right.name} lighter</p></Panel>
            <Panel className="p-5"><h4 className="mb-1 text-sm font-semibold text-foreground">Starters and bench</h4>{chart(split, "compare-split")}</Panel>
          </div>
          {a !== b && <RankOverTime overview={overview} teamIds={[a, b]} mode="power" />}
          <div className="grid gap-4 md:grid-cols-2">
            {[left, right].map((team) => (
              <Panel key={team.teamId} className="p-4">
                <h4 className="mb-3 truncate text-sm font-semibold text-foreground">{team.name}</h4>
                <div className="space-y-3">
                  {VALUE_POSITIONS.map((position) => (
                    <div key={position}>
                      <p className="mb-1 flex justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"><span>{position}</span><span className="tabular-nums">{money(team.byPosition[position])} · #{team.positionRank[position]}</span></p>
                      <ul className="space-y-1">
                        {team.players[position].map((player) => (
                          <li key={player.id} className="flex items-center gap-2 text-sm">
                            <PlayerAvatar player={player} size={22} />
                            <PlayerName player={player} className="min-w-0 flex-1 truncate text-foreground" />
                            <RankTag player={player} /><span className="w-12 shrink-0 text-right tabular-nums text-muted-foreground">{money(playerValue(player))}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </Panel>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
