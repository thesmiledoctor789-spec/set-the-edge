// Value badge — colored by direction with tier intensity. Green = "Vegas
// Higher / value" (market drafting too late); red = "Vegas Lower /
// overpriced" (market drafting too early). Never claims Vegas is correct.
import { cn } from "@/lib/utils";
import type { PlatformComparison } from "@/lib/vegas/comparison";

// Static class maps per direction+tier — dynamic Tailwind class strings
// aren't extracted at build time, so every variant is spelled out.
const VALUE_CLASSES: Record<string, string> = {
  minimal: "bg-success/10 text-success border-success/40",
  moderate: "bg-success/20 text-success border-success/40",
  significant: "bg-success/30 text-success border-success/50",
  major: "bg-success/40 text-success border-success/60",
};
const OVERPRICED_CLASSES: Record<string, string> = {
  minimal: "bg-destructive/10 text-destructive border-destructive/40",
  moderate: "bg-destructive/20 text-destructive border-destructive/40",
  significant: "bg-destructive/30 text-destructive border-destructive/50",
  major: "bg-destructive/40 text-destructive border-destructive/60",
};
const NEUTRAL_CLASSES = "bg-secondary/50 text-muted-foreground border-border";

export function formatDiff(diff: number | null): string {
  if (diff === null) return "—";
  if (diff === 0) return "0";
  return diff > 0 ? `+${diff}` : `${diff}`;
}

export function ValueBadge({
  comparison,
  className,
}: {
  comparison: PlatformComparison | undefined;
  className?: string;
}) {
  if (!comparison || comparison.difference === null) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const { difference, direction, tier } = comparison;
  // "value" means Vegas ranks the player HIGHER than ADP (negative diff).
  const color =
    direction === "value"
      ? (VALUE_CLASSES[tier] ?? VALUE_CLASSES.minimal)
      : direction === "overpriced"
        ? (OVERPRICED_CLASSES[tier] ?? OVERPRICED_CLASSES.minimal)
        : NEUTRAL_CLASSES;

  const label =
    direction === "value"
      ? "Vegas Higher"
      : direction === "overpriced"
        ? "Vegas Lower"
        : "Even";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-bold font-mono",
        color,
        className,
      )}
      title={`${label} · ${tier} disagreement (${formatDiff(difference)} vs ADP)`}
    >
      {formatDiff(difference)}
    </span>
  );
}

/** Small colored position pill. */
export function PositionPill({ position }: { position: string }) {
  const pos = position.toLowerCase();
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-bold uppercase",
        `text-pos-${pos}`,
      )}
    >
      {position}
    </span>
  );
}
