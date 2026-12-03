import type { Bet } from "@workspace/dih-api-client-react";
import { cn } from "@/lib/utils";
import { fmtDate, odds } from "@/lib/format";

const LABEL: Record<string, string> = { matching: "Matching", verified: "Auto-verified", flagged: "Flagged", awaiting_approval: "Awaiting approval" };
const TONE: Record<string, string> = {
  matching: "border-dashed text-muted-foreground",
  verified: "border-win/50 text-win",
  flagged: "border-loss/50 text-loss",
  awaiting_approval: "border-primary/60 text-primary",
};

export function AutomationTag({ status, className }: { status?: string | null; className?: string }) {
  if (!status || status === "manual") return null;
  return (
    <span className={cn("num rounded-[3px] border px-1.5 text-[10px] font-bold uppercase tracking-widest", TONE[status] ?? "text-muted-foreground", className)} title="Automatic verification status" data-testid="tag-automation-status">
      {LABEL[status] ?? status.replace(/_/g, " ")}
    </span>
  );
}

export function hasMovement(b: Bet) {
  return b.current_odds != null;
}

export function MovementLine({ bet, timezone }: { bet: Bet; timezone: string }) {
  if (bet.current_odds == null) return null;
  const m = bet.movement_pct;
  return (
    <span className="num" data-testid={`text-movement-${bet.id}`}>
      {odds(bet.current_odds)}
      {bet.current_book && <span className="text-muted-foreground"> · {bet.current_book}</span>}
      {m != null && <span className={cn("ml-1", m > 0 ? "text-win" : m < 0 ? "text-loss" : "text-muted-foreground")}>{m > 0 ? "+" : ""}{m.toFixed(2)}%</span>}
      {bet.current_snapshot_time && <span className="text-muted-foreground"> · {fmtDate(bet.current_snapshot_time, timezone)}</span>}
    </span>
  );
}
