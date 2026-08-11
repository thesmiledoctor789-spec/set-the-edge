import { DraftPick } from "@/lib/draft/models";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEffect, useRef } from "react";

interface DraftHistoryProps {
  history: DraftPick[];
  /** Team names keyed by team id. */
  teamNames?: Record<string, string>;
}

export function DraftHistory({ history, teamNames }: DraftHistoryProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const getPositionColor = (pos: string) => {
    switch(pos.toUpperCase()) {
      case 'QB': return 'text-pos-qb';
      case 'RB': return 'text-pos-rb';
      case 'WR': return 'text-pos-wr';
      case 'TE': return 'text-pos-te';
      case 'K': return 'text-pos-k';
      case 'DST':
      case 'DEF':
      case 'D/ST': return 'text-pos-dst';
      default: return 'text-muted-foreground';
    }
  };

  // Auto-scroll to bottom when new picks arrive
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [history.length]);

  return (
    <div className="flex flex-col h-full bg-background border border-border/50 rounded-xl overflow-hidden glass-panel">
      <div className="p-4 border-b border-border/50 bg-background/50">
        <h3 className="font-display font-bold text-lg">Draft History</h3>
      </div>
      
      <div className="flex-1 overflow-auto custom-scrollbar" ref={scrollRef}>
        <Table className="overflow-visible">
          <TableHeader className="sticky top-0 bg-background z-10 shadow-sm shadow-border/50">
            <TableRow>
              <TableHead className="w-[40px] text-center">#</TableHead>
              <TableHead className="w-[60px]">Pick</TableHead>
              <TableHead>Team</TableHead>
              <TableHead>Player</TableHead>
              <TableHead className="w-[50px]">Pos</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center h-24 text-muted-foreground">
                  No picks yet
                </TableCell>
              </TableRow>
            ) : (
              history.map((pick) => (
                <TableRow key={pick.overallPick} className="animate-in fade-in slide-in-from-left-2 duration-300">
                  <TableCell className="font-mono text-xs text-muted-foreground text-center">
                    {pick.overallPick}
                  </TableCell>
                  <TableCell className="font-mono text-xs font-semibold whitespace-nowrap">
                    {pick.round}.{pick.pickInRound.toString().padStart(2, '0')}
                  </TableCell>
                  <TableCell className="text-xs truncate max-w-[100px]" title={pick.teamId}>
                    {teamNames?.[pick.teamId] ?? `Team ${pick.teamId.replace('team-', '')}`}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-sm truncate">{pick.player.name}</span>
                      {pick.isKeeper && (
                        <span
                          className="shrink-0 rounded bg-primary/15 px-1 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary"
                          title="Keeper"
                        >
                          K
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className={`text-xs font-semibold uppercase tracking-wide ${getPositionColor(pick.player.position)}`}>
                      {pick.player.position}
                    </span>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
