// Disagreement highlights: top Vegas-value targets and top overpriced players
// for the focus platform, with a small threshold settings popover. These are
// ranking disagreements, not claims of certainty.
import { Settings2, TrendingDown, TrendingUp } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PositionPill, ValueBadge } from "@/components/ValueBadge";
import { platformMeta, type PlatformId } from "@/lib/market/marketModels";
import type { TierThresholds } from "@/lib/vegas/comparison";
import type { BoardPlayer } from "@/lib/vegas/board";

interface DisagreementsProps {
  rows: BoardPlayer[];
  focusPlatform: PlatformId;
  tiers: TierThresholds;
  onTiersChange: (t: TierThresholds) => void;
  onRowClick: (player: BoardPlayer) => void;
}

/** Top N players by value direction for the focus platform. */
function topByDirection(
  rows: BoardPlayer[],
  focus: PlatformId,
  direction: "value" | "overpriced",
  n = 8,
): BoardPlayer[] {
  return rows
    .filter((r) => r.comparisons[focus]?.direction === direction)
    .sort((a, b) => {
      const da = Math.abs(a.comparisons[focus]?.difference ?? 0);
      const db = Math.abs(b.comparisons[focus]?.difference ?? 0);
      return db - da;
    })
    .slice(0, n);
}

export function Disagreements({
  rows,
  focusPlatform,
  tiers,
  onTiersChange,
  onRowClick,
}: DisagreementsProps) {
  const label = platformMeta(focusPlatform).label;
  const targets = topByDirection(rows, focusPlatform, "value");
  const overpriced = topByDirection(rows, focusPlatform, "overpriced");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Biggest market disagreements vs{" "}
          <span className="font-bold text-foreground">{label}</span> ADP.
        </p>
        <TierSettings tiers={tiers} onChange={onTiersChange} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <DisagreementCard
          title="Vegas Value Targets"
          subtitle="Vegas ranks higher than ADP — potential value"
          icon={<TrendingUp className="h-4 w-4 text-success" />}
          rows={targets}
          focusPlatform={focusPlatform}
          onRowClick={onRowClick}
          testid="targets-card"
        />
        <DisagreementCard
          title="Potentially Overpriced"
          subtitle="Vegas ranks lower than ADP — drafted early"
          icon={<TrendingDown className="h-4 w-4 text-destructive" />}
          rows={overpriced}
          focusPlatform={focusPlatform}
          onRowClick={onRowClick}
          testid="overpriced-card"
        />
      </div>
    </div>
  );
}

function DisagreementCard({
  title,
  subtitle,
  icon,
  rows,
  focusPlatform,
  onRowClick,
  testid,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  rows: BoardPlayer[];
  focusPlatform: PlatformId;
  onRowClick: (p: BoardPlayer) => void;
  testid: string;
}) {
  return (
    <div
      className="rounded-lg border border-border/50 p-3"
      data-testid={testid}
    >
      <div className="mb-1 flex items-center gap-2">
        {icon}
        <h3 className="font-display font-bold">{title}</h3>
      </div>
      <p className="mb-2 text-xs text-muted-foreground">{subtitle}</p>
      <div className="space-y-1">
        {rows.length === 0 && (
          <p className="py-3 text-center text-xs text-muted-foreground">
            No notable disagreements.
          </p>
        )}
        {rows.map((r) => (
          <button
            key={r.playerKey}
            onClick={() => onRowClick(r)}
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-secondary/50"
          >
            <span className="flex items-center gap-2">
              <PositionPill position={r.position} />
              <span className="text-sm font-semibold">{r.name}</span>
              <span className="text-xs text-muted-foreground">
                {r.position}
                {r.positionRank}
              </span>
            </span>
            <ValueBadge comparison={r.comparisons[focusPlatform]} />
          </button>
        ))}
      </div>
    </div>
  );
}

function TierSettings({
  tiers,
  onChange,
}: {
  tiers: TierThresholds;
  onChange: (t: TierThresholds) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="font-bold"
          data-testid="tier-settings"
        >
          <Settings2 className="mr-1.5 h-3.5 w-3.5" />
          Thresholds
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-3">
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Disagreement Tiers
        </p>
        <TierInput
          label="Minimal (≤)"
          value={tiers.minimal}
          onChange={(v) => onChange({ ...tiers, minimal: v })}
        />
        <TierInput
          label="Moderate (≤)"
          value={tiers.moderate}
          onChange={(v) => onChange({ ...tiers, moderate: v })}
        />
        <TierInput
          label="Significant (≤)"
          value={tiers.significant}
          onChange={(v) => onChange({ ...tiers, significant: v })}
        />
        <p className="text-[11px] text-muted-foreground">
          Above significant counts as a major disagreement.
        </p>
      </PopoverContent>
    </Popover>
  );
}

function TierInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Label className="text-xs">{label}</Label>
      <Input
        type="number"
        min={0}
        value={value}
        className="h-8 w-20"
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n >= 0) onChange(n);
        }}
      />
    </div>
  );
}
