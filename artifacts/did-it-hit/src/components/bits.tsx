import { type ReactNode } from "react";
import { Link } from "wouter";
import { AlertTriangle, ArrowUpRight, FileX2, Hourglass, Layers, RotateCw } from "lucide-react";
import type { Bet, TrendPoint } from "@workspace/dih-api-client-react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { BET_TYPE_LABEL, fmtDate, initials, odds, plClass, units } from "@/lib/format";
import { AutomationTag, MovementLine } from "@/components/automation";
import { usePrefs } from "@/components/prefs";

const LEAGUE_TONE: Record<string, string> = {
  NFL: "border-foreground/30",
  NBA: "border-primary/60",
  MLB: "border-foreground/20 border-dashed",
  NHL: "border-foreground/40",
  WNBA: "border-primary/40 border-dashed",
};

export function LeagueBadge({ league, className }: { league: string; className?: string }) {
  return (
    <span
      data-testid={`badge-league-${league}`}
      className={cn(
        "num inline-flex h-5 items-center rounded-[3px] border px-1.5 text-[10px] font-bold tracking-wider text-foreground/80",
        LEAGUE_TONE[league] ?? "border-border",
        className,
      )}
    >
      {league}
    </span>
  );
}

export function DemoTag({ className }: { className?: string }) {
  return (
    <span
      data-testid="tag-demo"
      title="Fictional creator and picks seeded for demonstration"
      className={cn(
        "num inline-flex h-5 items-center rounded-[3px] bg-primary/15 px-1.5 text-[10px] font-bold uppercase tracking-widest text-primary",
        className,
      )}
    >
      Demo data
    </span>
  );
}

const RESULT_STYLE: Record<string, string> = {
  win: "bg-win/15 text-win",
  loss: "bg-loss/15 text-loss",
  push: "bg-muted text-muted-foreground",
  void: "bg-muted text-muted-foreground line-through",
  pending: "bg-primary/10 text-primary",
  no_bet: "bg-muted text-muted-foreground",
};

export function ResultTag({ result, className }: { result?: string; className?: string }) {
  const r = result ?? "pending";
  return (
    <span
      data-testid={`status-result-${r}`}
      className={cn(
        "num inline-flex h-5 min-w-[3.25rem] items-center justify-center rounded-[3px] px-1.5 text-[10px] font-bold uppercase tracking-widest",
        RESULT_STYLE[r],
        className,
      )}
    >
      {r === "pending" ? "Open" : r === "no_bet" ? "No bet" : r}
    </span>
  );
}

export function Initials({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const s = size === "lg" ? "h-16 w-16 text-xl" : size === "sm" ? "h-7 w-7 text-[10px]" : "h-10 w-10 text-sm";
  return (
    <div
      aria-hidden
      className={cn(
        "num grid shrink-0 place-items-center rounded-full border border-primary/40 bg-primary/10 font-bold text-primary",
        s,
      )}
    >
      {initials(name)}
    </div>
  );
}

export function AwaitingLineTag({ className }: { className?: string }) {
  return (
    <span
      title="No verified game, price or profit yet. A later line lookup will fill these in or flag a mismatch for review."
      data-testid="tag-awaiting-line"
      className={cn("num inline-flex h-5 items-center gap-1 rounded-[3px] border border-dashed border-primary/70 bg-primary/5 px-1.5 text-[10px] font-bold uppercase tracking-wider text-primary", className)}
    >
      <Hourglass className="h-3 w-3" /> Awaiting line
    </span>
  );
}

export function isAwaitingLine(b: Pick<Bet, "line_status" | "verified_odds">) {
  return b.line_status === "pending_lookup" || b.verified_odds === null;
}

export function PL({ value, className, suffix = "u" }: { value: number | null | undefined; className?: string; suffix?: string }) {
  if (value === null || value === undefined) {
    return <span className={cn("num font-semibold text-muted-foreground", className)} title="Profit needs a verified price" data-testid="text-pl-unavailable">{"\u2014"}</span>;
  }
  return (
    <span className={cn("num font-semibold", plClass(value), className)}>
      {suffix === "u" ? units(value) : value}
    </span>
  );
}

export function Stat({
  label,
  value,
  sub,
  className,
  testId,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <div className={cn("min-w-0", className)} data-testid={testId}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{label}</div>
      <div className="num mt-1 truncate text-xl font-bold leading-none sm:text-2xl">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function TrendLine({
  points,
  height = 44,
  className,
}: {
  points: TrendPoint[];
  height?: number;
  className?: string;
}) {
  if (!points || points.length < 2) {
    return (
      <div className={cn("grid place-items-center text-[10px] uppercase tracking-widest text-muted-foreground", className)} style={{ height }}>
        Not enough settled picks
      </div>
    );
  }
  const W = 200;
  const vals = points.map((p) => p.official);
  const min = Math.min(0, ...vals);
  const max = Math.max(0, ...vals);
  const span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => height - 2 - ((v - min) / span) * (height - 4);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.official).toFixed(1)}`).join(" ");
  const last = points[points.length - 1].official;
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className={cn("w-full overflow-visible", className)} style={{ height }} role="img" aria-label="Cumulative units trend">
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" strokeDasharray="2 3" />
      <path d={path} fill="none" className={last >= 0 ? "stroke-win" : "stroke-loss"} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export function ErrorState({ title = "Could not load this", message, onRetry }: { title?: string; message?: string; onRetry?: () => void }) {
  return (
    <div className="rise rounded-md border border-dashed border-loss/40 bg-loss/5 p-6 text-center" data-testid="state-error">
      <AlertTriangle className="mx-auto h-5 w-5 text-loss" />
      <div className="mt-2 font-semibold">{title}</div>
      {message && <p className="num mx-auto mt-1 max-w-md text-xs text-muted-foreground">{message}</p>}
      {onRetry && (
        <button
          onClick={onRetry}
          data-testid="button-retry"
          className="mt-4 inline-flex items-center gap-1.5 rounded-[4px] border px-3 py-1.5 text-xs font-semibold transition-colors hover:border-primary hover:text-primary"
        >
          <RotateCw className="h-3.5 w-3.5" /> Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="rise ledger-grid rounded-md border border-dashed p-8 text-center sm:p-12" data-testid="state-empty">
      <FileX2 className="mx-auto h-6 w-6 text-muted-foreground" />
      <div className="display mt-3 text-lg font-bold">{title}</div>
      {body && <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function RowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" data-testid="state-loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-14 w-full rounded-md" style={{ opacity: 1 - i * 0.12 }} />
      ))}
    </div>
  );
}

export function selectionLine(b: Pick<Bet, "selection" | "line_point" | "player_name">) {
  const pt = b.line_point === null || b.line_point === undefined ? "" : ` ${b.line_point > 0 ? "+" : ""}${b.line_point}`;
  const sel = b.selection.includes(String(b.line_point ?? "\u0000")) ? b.selection : `${b.selection}${pt}`;
  return b.player_name && !sel.includes(b.player_name) ? `${b.player_name} · ${sel}` : sel;
}

export function BetRow({ bet, showCreator = true }: { bet: Bet; showCreator?: boolean }) {
  const { timezone } = usePrefs();
  return (
    <Link
      href={`/bets/${bet.id}`}
      data-testid={`row-bet-${bet.id}`}
      className={cn("row-hover group grid grid-cols-[1fr_auto] items-center gap-3 border-b px-3 py-3 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_7rem_6rem_5.5rem] sm:px-4", bet.deleted_at && "opacity-60")}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <LeagueBadge league={bet.is_parlay ? "PARLAY" : bet.league} />
          {bet.is_parlay && <Layers className="h-3 w-3" />}
          <span className="uppercase tracking-wider">{BET_TYPE_LABEL[bet.bet_type] ?? bet.bet_type}</span>
          {bet.season_type === "postseason" && <span className="uppercase tracking-wider text-primary">Post</span>}
          {showCreator && <span className="truncate">· {bet.creator_name}</span>}
          {bet.is_demo && <DemoTag />}
          {bet.deleted_at && <span className="font-bold uppercase text-loss">Removed</span>}
          {isAwaitingLine(bet) && <AwaitingLineTag />}
          <AutomationTag status={bet.automation_status} />
          {bet.record_excluded && <span className="text-xs font-semibold text-loss">Excluded from record</span>}
          {Boolean(bet.matching_flags?.length) && <span className="text-xs text-muted-foreground">{bet.matching_flags?.join(" · ")}</span>}
        </div>
        <div className="mt-1 truncate font-semibold group-hover:text-primary">{selectionLine(bet)}</div>
        <div className="truncate text-xs text-muted-foreground">
          {bet.event_name ?? (bet.week != null ? `NFL week ${bet.week} · game not matched` : "Game not matched")} · {fmtDate(bet.posted_at, timezone)}
        </div>
        {bet.current_odds != null && <div className="truncate text-[11px] text-muted-foreground">now <MovementLine bet={bet} timezone={timezone} /></div>}
      </div>
      <div className="hidden text-right sm:block">
        <div className="num font-bold">{odds(bet.verified_odds)}</div>
        <div className={cn("num text-[11px]", bet.verified_odds !== null && bet.line_status !== "found" ? "text-primary" : "text-muted-foreground")}>
          {bet.verified_odds === null ? "no price yet" : bet.line_status === "found" ? "verified market" : "manual · unverified"}
        </div>
      </div>
      <div className="hidden justify-self-end sm:block">
        <ResultTag result={bet.record_excluded ? "no_bet" : bet.result} />
      </div>
      <div className="flex items-center justify-end gap-2 text-right">
        <div>
          <div className="sm:hidden"><ResultTag result={bet.record_excluded ? "no_bet" : bet.result} /></div>
          <PL value={bet.profit} className="text-base" />
          <div className="num text-[10px] text-muted-foreground sm:hidden">{odds(bet.verified_odds)}</div>
        </div>
        <ArrowUpRight className="hidden h-4 w-4 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100 sm:block" />
      </div>
    </Link>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  testId,
}: {
  value: T;
  onChange: (v: NoInfer<T>) => void;
  options: { value: NoInfer<T>; label: string }[];
  testId?: string;
}) {
  return (
    <div className="inline-flex rounded-[5px] border bg-card p-0.5" data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          data-testid={`${testId}-${o.value}`}
          className={cn(
            "num rounded-[3px] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider transition-colors",
            value === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
