// Vegas Value Draft Profile (PREMIUM). The user picks platform + scoring +
// basic league settings (teams, starters); we regenerate the VOR-based Vegas
// rankings for those settings and offer a CSV download that imports cleanly
// into Redraft Assistant. Research surfaces stay FREE — only this generator +
// CSV export are gated with the standard pattern:
//   guest → useAccountGate signup modal; free → UpgradeModal; premium → run.
import { useMemo, useState } from "react";
import { Download, Lock } from "lucide-react";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
  useEntitlements,
} from "@workspace/access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PositionPill, Unavailable } from "@/components/ValueBadge";
import { fmtNumber } from "@/lib/format";
import { buildLeague, scoringOptions, type ScoringOption } from "@/lib/scoring/league";
import {
  PLATFORMS,
  platformMeta,
  type PlatformDataset,
  type PlatformId,
} from "@/lib/market/marketModels";
import type { PlayerPropsResponse } from "@/lib/props/propsModels";
import { buildVegasValueBoard, type BoardPlayer } from "@/lib/vegas/board";
import { buildRankingsCsv, downloadCsv } from "@/lib/vegas/csvExport";

interface DraftProfileProps {
  props: PlayerPropsResponse | null;
  datasets: Partial<Record<PlatformId, PlatformDataset>>;
}

export function DraftProfile({ props, datasets }: DraftProfileProps) {
  const { isPremium, isSignedIn } = useEntitlements();
  const { requireAccount, gateModal } = useAccountGate();
  const [showUpgrade, setShowUpgrade] = useState(false);

  const [platform, setPlatform] = useState<PlatformId>("sleeper");
  const [scoring, setScoring] = useState<ScoringOption>("Half PPR");
  const [teams, setTeams] = useState(12);
  const [qbSlots, setQbSlots] = useState(1);
  const [rbSlots, setRbSlots] = useState(2);
  const [wrSlots, setWrSlots] = useState(3);
  const [teSlots, setTeSlots] = useState(1);
  const [flexSlots, setFlexSlots] = useState(1);

  // Preview is computed live (FREE to preview); the gate is on export.
  const board: BoardPlayer[] = useMemo(() => {
    if (!props) return [];
    const league = buildLeague({
      scoring,
      size: teams as 8 | 10 | 12 | 14 | 16,
      qbSlots,
      rbSlots,
      wrSlots,
      teSlots,
      flexSlots,
    });
    // The Draft Profile orders by VEGAS DRAFT VALUE (VOR), NOT the pure Vegas
    // projection rank — this is the "How should I draft?" view, so scarcity /
    // replacement value intentionally drive the ordering here.
    return buildVegasValueBoard({
      props: props.players,
      datasets,
      fallbackPlatform: platform,
      league,
    }).players.sort(
      (a, b) => a.draftValueOverallRank - b.draftValueOverallRank,
    );
  }, [props, datasets, platform, scoring, teams, qbSlots, rbSlots, wrSlots, teSlots, flexSlots]);

  const handleExport = () => {
    // Standard premium gating pattern.
    if (!isSignedIn) {
      track(AnalyticsEvents.premiumFeatureClicked, {
        tool: "vegas-value",
        feature: "vegas-value-profile-csv",
      });
      requireAccount("vegas-value-profile-csv");
      return;
    }
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    const csv = buildRankingsCsv(board, platform);
    downloadCsv(
      `vegas-value-${platform}-${scoring.replace(/\s+/g, "-").toLowerCase()}.csv`,
      csv,
    );
  };

  const availablePlatforms = PLATFORMS.filter((p) => p.available);

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-primary" />
          <h2 className="font-display text-lg font-extrabold">
            Vegas Value Draft Profile
          </h2>
          <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
            Premium
          </span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Generate a VOR-based Vegas ranking for your exact platform and league
          settings, then download a CSV that imports directly into Redraft
          Assistant. Vegas projections replace the platform projection;
          everything else stays standard Redraft.
        </p>
      </div>

      {/* Settings */}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Field label="Platform">
          <Select
            value={platform}
            onValueChange={(v) => setPlatform(v as PlatformId)}
          >
            <SelectTrigger data-testid="profile-platform">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {availablePlatforms.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Scoring">
          <Select
            value={scoring}
            onValueChange={(v) => setScoring(v as ScoringOption)}
          >
            <SelectTrigger data-testid="profile-scoring">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scoringOptions.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <NumField label="Teams" value={teams} min={4} max={16} onChange={setTeams} />
        <NumField label="QB" value={qbSlots} min={0} max={2} onChange={setQbSlots} />
        <NumField label="RB" value={rbSlots} min={0} max={4} onChange={setRbSlots} />
        <NumField label="WR" value={wrSlots} min={0} max={4} onChange={setWrSlots} />
        <NumField label="TE" value={teSlots} min={0} max={3} onChange={setTeSlots} />
        <NumField label="FLEX" value={flexSlots} min={0} max={3} onChange={setFlexSlots} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={handleExport} className="font-bold" data-testid="export-csv">
          <Download className="mr-1.5 h-4 w-4" />
          Download CSV
        </Button>
        <p className="text-xs text-muted-foreground">
          Preview shows the top players below; export unlocks the full ranked
          list.
        </p>
      </div>

      {/* How to import note */}
      <div className="rounded-md border border-border/50 bg-secondary/20 p-3 text-xs text-muted-foreground">
        <span className="font-bold text-foreground">
          How to import into Redraft:
        </span>{" "}
        In Redraft Assistant, open your Draft Profile, go to Rankings, choose
        "Import CSV", and select this file. The header
        (<code>rank,name,position,team,...</code>) matches Redraft's importer,
        so your Vegas order applies instantly.
      </div>

      {/* Preview */}
      <div className="overflow-x-auto rounded-lg border border-border/50">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">Rank</TableHead>
              <TableHead>Player</TableHead>
              <TableHead className="text-right">Vegas FP</TableHead>
              <TableHead className="text-right">Pos Rank</TableHead>
              <TableHead className="text-right">
                {platformMeta(platform).label} ADP
              </TableHead>
              <TableHead className="text-right">Diff</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {board.slice(0, 40).map((p, i) => {
              const cmp = p.comparisons[platform];
              return (
                <TableRow key={p.playerKey}>
                  <TableCell className="font-mono text-muted-foreground">
                    {i + 1}
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <PositionPill position={p.position} />
                      <span className="font-semibold">{p.name}</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {fmtNumber(p.fantasyPoints)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {p.position}
                    {p.draftValuePositionRank}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {cmp?.platformAdp != null ? (
                      fmtNumber(cmp.platformAdp)
                    ) : (
                      <Unavailable />
                    )}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {cmp?.difference != null ? (
                      cmp.difference > 0 ? (
                        `+${cmp.difference}`
                      ) : (
                        cmp.difference
                      )
                    ) : (
                      <Unavailable />
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <UpgradeModal
        open={showUpgrade}
        onClose={() => setShowUpgrade(false)}
        feature="Vegas Value Draft Profile"
      />
      {gateModal}
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

function NumField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <Field label={label}>
      <Input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
      />
    </Field>
  );
}
