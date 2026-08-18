// Player browser table. Columns: Player / Team / Vegas FP / Vegas Rank
// (overall #N + positional POSn, sorted PURELY by Vegas FP) / focus-platform
// ADP / focus-platform Positional Rank / Vegas-vs-ADP Value badge / other
// platforms' value (compact). Sorting + filters live in the parent and are
// passed in as already-sorted/filtered rows.
import { ArrowUpDown } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ValueBadge, PositionPill, Unavailable } from "@/components/ValueBadge";
import { fmtNumber } from "@/lib/format";
import { platformMeta, type PlatformId } from "@/lib/market/marketModels";
import type { BoardPlayer } from "@/lib/vegas/board";

export type SortKey =
  | "vegasRank"
  | "adp"
  | "largestValue"
  | "largestOvervaluation"
  | "absDiff"
  | "fantasyPoints"
  | "position"
  | "name";

export const SORT_LABELS: Record<SortKey, string> = {
  vegasRank: "Vegas Rank",
  adp: "Focus ADP",
  largestValue: "Largest Vegas Value",
  largestOvervaluation: "Largest Overvaluation",
  absDiff: "Largest Abs. Difference",
  fantasyPoints: "Fantasy Points",
  position: "Position",
  name: "Player",
};

interface PlayerTableProps {
  rows: BoardPlayer[];
  focusPlatform: PlatformId;
  otherPlatforms: PlatformId[];
  onRowClick: (player: BoardPlayer) => void;
  onSortClick: () => void;
}

export function PlayerTable({
  rows,
  focusPlatform,
  otherPlatforms,
  onRowClick,
  onSortClick,
}: PlayerTableProps) {
  const focusLabel = platformMeta(focusPlatform).label;

  return (
    <div className="overflow-x-auto rounded-lg border border-border/50">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-8">
              <button
                onClick={onSortClick}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Change sort"
                data-testid="sort-toggle"
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
              </button>
            </TableHead>
            <TableHead>Player</TableHead>
            <TableHead className="hidden sm:table-cell">Team</TableHead>
            <TableHead className="text-right" title="Fantasy points projected from betting markets">
              Vegas FP
            </TableHead>
            <TableHead className="text-right" title="Rank by Vegas projected fantasy points">
              Vegas Rank
            </TableHead>
            <TableHead
              className="text-right font-bold text-foreground"
              title={`${focusLabel} average draft position`}
            >
              {focusLabel} ADP
            </TableHead>
            <TableHead
              className="hidden text-right font-bold text-foreground sm:table-cell"
              title={`${focusLabel} positional draft rank`}
            >
              {focusLabel} Pos Rank
            </TableHead>
            <TableHead
              className="text-right font-bold text-foreground"
              title="Spots Vegas ranks the player above (+) or below (-) their ADP"
            >
              {focusLabel} Value
            </TableHead>
            {otherPlatforms.map((p) => (
              <TableHead key={p} className="hidden text-right md:table-cell">
                {platformMeta(p).label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const focus = row.comparisons[focusPlatform];
            return (
              <TableRow
                key={row.playerKey}
                className="cursor-pointer"
                onClick={() => onRowClick(row)}
                data-testid={`player-row-${row.playerKey}`}
              >
                <TableCell className="text-xs font-mono text-muted-foreground">
                  {row.overallRank}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <PositionPill position={row.position} />
                    <span className="font-semibold">{row.name}</span>
                  </div>
                </TableCell>
                <TableCell className="hidden text-muted-foreground sm:table-cell">
                  {row.nflTeam || "FA"}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {fmtNumber(row.fantasyPoints)}
                </TableCell>
                <TableCell className="text-right font-mono">
                  <span className="font-bold">#{row.overallRank}</span>
                  <span className="ml-1 text-xs text-muted-foreground">
                    {row.position}
                    {row.positionRank}
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono">
                  {focus?.platformAdp != null ? (
                    fmtNumber(focus.platformAdp)
                  ) : (
                    <Unavailable />
                  )}
                </TableCell>
                <TableCell
                  className="hidden text-right font-mono sm:table-cell"
                  data-testid={`platform-posrank-${row.playerKey}`}
                >
                  {focus?.platformPositionRank != null ? (
                    `${row.position}${focus.platformPositionRank}`
                  ) : (
                    <Unavailable />
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <ValueBadge comparison={focus} />
                </TableCell>
                {otherPlatforms.map((p) => (
                  <TableCell key={p} className="hidden text-right md:table-cell">
                    <ValueBadge comparison={row.comparisons[p]} />
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {rows.length === 0 && (
        <div className="p-8 text-center text-sm text-muted-foreground">
          No players match the current filters.
        </div>
      )}
    </div>
  );
}
