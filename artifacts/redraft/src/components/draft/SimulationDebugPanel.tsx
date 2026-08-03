// Developer Debug panel — development/tuning only. Shows every simulated
// pick with its market context (ADP vs actual pick) and the reason.
import { useState } from "react";
import { Bug, ChevronDown, ChevronUp } from "lucide-react";
import { SimulatedPickDebug } from "@/lib/simulation/simulationEngine";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function SimulationDebugPanel({ log }: { log: SimulatedPickDebug[] }) {
  const [open, setOpen] = useState(false);

  const describeDiff = (diff: number) =>
    diff === 0
      ? "at ADP"
      : diff > 0
        ? `${diff} early`
        : `${-diff} late`;

  return (
    <div className="w-full bg-background border border-border/50 rounded-xl glass-panel overflow-hidden">
      <Button
        variant="ghost"
        onClick={() => setOpen((o) => !o)}
        data-testid="toggle-sim-debug"
        className="w-full justify-between px-4 py-3 h-auto font-bold text-sm text-muted-foreground hover:text-foreground"
      >
        <span className="flex items-center gap-2">
          <Bug className="h-4 w-4" />
          Developer Debug — Simulated Picks ({log.length})
        </span>
        {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </Button>
      {open && (
        <div className="max-h-64 overflow-auto custom-scrollbar border-t border-border/50">
          <Table>
            <TableHeader className="sticky top-0 bg-background z-10">
              <TableRow>
                <TableHead className="w-[52px]">Pick</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Player</TableHead>
                <TableHead className="w-[60px]">ADP</TableHead>
                <TableHead className="w-[90px]">ADP Diff</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="w-[64px]">Score</TableHead>
                <TableHead className="w-[52px]">ADP S</TableHead>
                <TableHead className="w-[52px]">Need</TableHead>
                <TableHead className="w-[52px]">Start</TableHead>
                <TableHead className="w-[52px]">Flex</TableHead>
                <TableHead className="w-[52px]">Bal</TableHead>
                <TableHead className="w-[52px]">QB T</TableHead>
                <TableHead className="w-[52px]">TE T</TableHead>
                <TableHead className="w-[52px]">Rand</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={15} className="text-center h-16 text-muted-foreground text-xs">
                    No simulated picks yet
                  </TableCell>
                </TableRow>
              ) : (
                [...log].reverse().map((entry) => (
                  <TableRow key={entry.overallPick} className="text-xs">
                    <TableCell className="font-mono">{entry.overallPick}</TableCell>
                    <TableCell className="font-semibold">{entry.teamName}</TableCell>
                    <TableCell>
                      {entry.playerName}
                      <span className="text-muted-foreground ml-1">{entry.position}</span>
                    </TableCell>
                    <TableCell className="font-mono">{entry.adp.toFixed(1)}</TableCell>
                    <TableCell
                      className={`font-mono ${
                        entry.adpDiff > 0
                          ? "text-success"
                          : entry.adpDiff < 0
                            ? "text-destructive"
                            : "text-muted-foreground"
                      }`}
                    >
                      {describeDiff(entry.adpDiff)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{entry.reason}</TableCell>
                    <TableCell className="font-mono">{entry.totalScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.adpScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.needScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.starterScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.flexScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.balanceScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.qbTimingScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.teTimingScore.toFixed(2)}</TableCell>
                    <TableCell className="font-mono">{entry.componentScores.randomScore.toFixed(2)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
