import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { swingGames } from "./teamValues";
import type { LeagueOverview } from "@workspace/api-client-react";
import { Clover, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Panel, TabHeader, YouBadge, selectedTeamIdOf } from "./LeagueUi";
import { calculateLuck, formatAllPlay, formatLuck, formatRecord, luckReason, type LuckTeam } from "./luck/luck";
import { LUCK_THEMES, drawLuckGraphic, luckGraphicBlob, luckGraphicFileName, type LuckTheme } from "./luck/luck-graphic";

function Verdict({ label, team, headline, text, tone }: {
  label: string; team: LuckTeam | null; headline: string; text: string; tone: "good" | "bad" | "best";
}) {
  if (!team) return null;
  const color = tone === "good" ? "text-emerald-500" : tone === "bad" ? "text-rose-500" : "text-primary";
  return (
    <Panel className="p-5">
      <p className={`text-[11px] font-bold uppercase tracking-widest ${color}`}>{label}</p>
      <p className="mt-2 font-display text-xl font-bold text-foreground">{team.teamName}</p>
      <p className={`font-display text-3xl font-black tabular-nums ${color}`}>{headline}</p>
      <p className="mt-2 text-sm text-muted-foreground">{text}</p>
    </Panel>
  );
}

function SwingGames({ overview, teamId }: { overview: LeagueOverview; teamId: string }) {
  const games = swingGames(overview, teamId);
  const group = (kind: "TOUGH_LOSS" | "LUCKY_WIN", title: string) => {
    const list = games.filter((game) => game.kind === kind);
    return (
      <div className="min-w-0">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
        {list.length === 0 ? <p className="text-sm text-muted-foreground">None</p> : (
          <ul className="space-y-1 text-sm">
            {list.map((game) => (
              <li key={game.week} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-foreground"><span className="text-muted-foreground">Wk {game.week}</span> vs {game.opponent}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{game.points.toFixed(1)} to {game.opponentPoints.toFixed(1)} · #{game.leagueRank} score of {game.teams}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };
  return <div className="sticky left-0 grid max-w-[calc(100vw-4.5rem)] gap-5 md:max-w-none md:grid-cols-2" data-testid={`luck-detail-${teamId}`}>{group("TOUGH_LOSS", "Lost with a top-half score")}{group("LUCKY_WIN", "Won with a bottom-half score")}</div>;
}

export function LeagueLuckTab({ overview }: { overview: LeagueOverview }) {
  const report = useMemo(() => calculateLuck(overview), [overview]);
  const selectedTeamId = selectedTeamIdOf(overview);
  const [theme, setTheme] = useState<LuckTheme>("settheedge");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const leagueName = overview.league.name;

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || report.teams.length === 0) return;
    let cancelled = false;
    const draw = () => {
      if (cancelled) return;
      try { drawLuckGraphic(canvas, { leagueName, report, theme }); } catch { /* preview is optional */ }
    };
    draw();
    // Redraw once web fonts finish loading so the preview matches the download.
    void document.fonts?.ready?.then(draw).catch(() => undefined);
    return () => { cancelled = true; };
  }, [leagueName, report, theme]);

  if (report.teams.length === 0) {
    return (
      <EmptyState icon={<Clover className="h-5 w-5" />} title="No finished games yet">
        Luck shows up once at least one week has final scores. Sync the league after this week's games.
      </EmptyState>
    );
  }

  const maxLuck = Math.max(1, ...report.teams.map(team => Math.abs(team.luck)));

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = await luckGraphicBlob({ leagueName, report, theme });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = luckGraphicFileName(leagueName, report.lastWeek);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't create the image. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="league-luck">
      <TabHeader
        title="Luck"
        subtitle={<>Who's winning more or less than their scoring deserves{report.lastWeek != null ? `, through Week ${report.lastWeek}` : ""}.</>}
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Verdict label="Luckiest" tone="good" team={report.luckiest}
          headline={report.luckiest ? formatLuck(report.luckiest.luck) : ""}
          text={report.luckiest ? luckReason(report.luckiest, report) : ""} />
        <Verdict label="Best team" tone="best" team={report.best}
          headline={report.best ? formatAllPlay(report.best) : ""}
          text={report.best ? `Best record against the whole league. Above the weekly median ${report.best.weeksAboveMedian} of ${report.best.games} weeks.` : ""} />
        <Verdict label="Unluckiest" tone="bad" team={report.unluckiest}
          headline={report.unluckiest ? formatLuck(report.unluckiest.luck) : ""}
          text={report.unluckiest ? luckReason(report.unluckiest, report) : ""} />
      </div>

      <Panel className="overflow-hidden">
        <div className="overflow-x-auto">
          <table aria-label="Luck by team" className="w-full whitespace-nowrap text-sm">
            <thead>
              <tr className="border-b border-border/60 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-3">Team</th>
                <th className="px-3 py-3 text-right">Record</th>
                <th className="hidden px-3 py-3 text-right sm:table-cell" title="Record if you played every team every week">Vs. everyone</th>
                <th className="hidden px-3 py-3 text-right sm:table-cell" title="Wins your scoring earned">Deserved wins</th>
                <th className="px-4 py-3 text-right">Luck</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {report.teams.map(team => {
                const mine = team.teamId === selectedTeamId;
                const width = `${(Math.abs(team.luck) / maxLuck) * 50}%`;
                return (
                  <Fragment key={team.teamId}>
                  <tr data-testid={`luck-row-${team.teamId}`} aria-expanded={open === team.teamId} onClick={() => setOpen(open === team.teamId ? null : team.teamId)} className={`cursor-pointer ${mine ? "bg-primary/[0.06]" : "hover:bg-muted/20"}`}>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2 font-semibold text-foreground">
                        <span className="max-w-[9rem] truncate sm:max-w-[16rem]">{team.teamName}</span>
                        {mine && <YouBadge />}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-foreground">{formatRecord(team)}</td>
                    <td className="hidden px-3 py-3 text-right tabular-nums text-muted-foreground sm:table-cell">{formatAllPlay(team)}</td>
                    <td className="hidden px-3 py-3 text-right tabular-nums text-muted-foreground sm:table-cell">{team.expectedWins.toFixed(1)}</td>
                    <td className="px-4 py-3">
                      <span className="flex items-center justify-end gap-3">
                        <span aria-hidden="true" className="relative hidden h-2 w-36 rounded-full bg-muted/50 sm:block">
                          <span className="absolute left-1/2 top-[-3px] h-[14px] w-px bg-border" />
                          <span className={`absolute top-0 h-2 rounded-full ${team.luck >= 0 ? "bg-emerald-500" : "bg-rose-500"}`}
                            style={team.luck >= 0 ? { left: "50%", width } : { right: "50%", width }} />
                        </span>
                        <span className={`w-12 text-right font-bold tabular-nums ${team.luck >= 0 ? "text-emerald-500" : "text-rose-500"}`}>{formatLuck(team.luck)}</span>
                      </span>
                    </td>
                  </tr>
                  {open === team.teamId && <tr><td colSpan={5} className="whitespace-normal bg-muted/20 px-4 py-4"><SwingGames overview={overview} teamId={team.teamId} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel className="p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="lg:w-72 lg:shrink-0">
            <h3 className="font-display text-lg font-bold text-foreground">Share it</h3>
            <p className="mt-1 text-sm text-muted-foreground">Download a graphic for the group chat.</p>
            <div role="radiogroup" aria-label="Graphic style" className="mt-4 flex flex-wrap gap-2">
              {LUCK_THEMES.map(option => (
                <button key={option.id} type="button" role="radio" aria-checked={theme === option.id}
                  onClick={() => setTheme(option.id)}
                  className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${theme === option.id ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"}`}>
                  {option.label}
                </button>
              ))}
            </div>
            <Button className="mt-4 gap-2" onClick={() => void download()} disabled={busy} data-testid="download-luck-graphic">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Download image
            </Button>
            {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          </div>
          <div className="min-w-0 flex-1">
            <canvas ref={previewRef} aria-label="Luck report preview" className="mx-auto block h-auto w-full max-w-md rounded-xl border border-border/60" />
          </div>
        </div>
      </Panel>
    </div>
  );
}
