import { useMemo, useState } from "react";
import { Player } from "@/lib/draft/models";
import { PlayerValue } from "@/lib/values/playerValueService";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type SortKey = "points" | "overall" | "pos" | "adp";

interface AvailablePlayersProps {
  players: Player[];
  /** Player values keyed by playerId (from the Player Value Service). */
  values: Map<string, PlayerValue>;
  onDraft: (playerId: string) => void;
  disabled: boolean;
}

export function AvailablePlayers({ players, values, onDraft, disabled }: AvailablePlayersProps) {
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("points");
  const [ascending, setAscending] = useState(false);

  const getPositionColor = (pos: string) => {
    switch(pos.toUpperCase()) {
      case 'QB': return 'text-pos-qb';
      case 'RB': return 'text-pos-rb';
      case 'WR': return 'text-pos-wr';
      case 'TE': return 'text-pos-te';
      default: return 'text-muted-foreground';
    }
  };

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setAscending((a) => !a);
    } else {
      setSortKey(key);
      // Points read best descending; ranks and ADP read best ascending.
      setAscending(key !== "points");
    }
  };

  const sortedPlayers = useMemo(() => {
    const metric = (p: Player): number => {
      const v = values.get(p.playerId);
      switch (sortKey) {
        case "points": return v?.fantasyPoints ?? 0;
        case "overall": return v?.overallRank ?? Number.MAX_SAFE_INTEGER;
        case "pos": return v?.positionalRank ?? Number.MAX_SAFE_INTEGER;
        case "adp": return p.adp;
      }
    };
    const filtered = players.filter(p =>
      p.name.toLowerCase().includes(search.toLowerCase())
    );
    return filtered.sort((a, b) => {
      const diff = metric(a) - metric(b);
      return (ascending ? diff : -diff) || a.adp - b.adp;
    });
  }, [players, values, search, sortKey, ascending]);

  const SortHeader = ({ label, k, className }: { label: string; k: SortKey; className?: string }) => (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => toggleSort(k)}
        data-testid={`sort-${k}`}
        className={`inline-flex items-center gap-1 font-semibold hover:text-foreground transition-colors ${
          sortKey === k ? "text-primary" : ""
        }`}
      >
        {label}
        {sortKey === k && (ascending
          ? <ArrowUp className="h-3 w-3" />
          : <ArrowDown className="h-3 w-3" />)}
      </button>
    </TableHead>
  );

  return (
    <div className="flex flex-col h-full bg-background border border-border/50 rounded-xl overflow-hidden glass-panel">
      <div className="p-4 border-b border-border/50 bg-background/50 flex flex-col gap-4">
        <h3 className="font-display font-bold text-lg">Available Players</h3>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search players..." 
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>
      
      <div className="flex-1 overflow-auto custom-scrollbar">
        <Table className="overflow-visible">
          <TableHeader className="sticky top-0 bg-background z-10 shadow-sm shadow-border/50">
            <TableRow>
              <TableHead>Player</TableHead>
              <TableHead className="w-[52px]">Pos</TableHead>
              <SortHeader label="FP" k="points" className="w-[64px]" />
              <SortHeader label="Ovr" k="overall" className="w-[56px]" />
              <SortHeader label="Pos#" k="pos" className="w-[60px]" />
              <SortHeader label="ADP" k="adp" className="w-[64px]" />
              <TableHead className="w-[72px] text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedPlayers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center h-24 text-muted-foreground">
                  No players found
                </TableCell>
              </TableRow>
            ) : (
              sortedPlayers.map((player) => {
                const value = values.get(player.playerId);
                return (
                  <TableRow key={player.playerId} className="hover:bg-secondary/20">
                    <TableCell>
                      <div className="font-bold text-sm">{player.name}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {player.nflTeam} · Bye {player.byeWeek}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className={`text-xs font-semibold uppercase tracking-wide ${getPositionColor(player.position)}`}>
                        {player.position}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs font-semibold">
                      {value ? value.fantasyPoints.toFixed(1) : "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {value ? value.overallRank : "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {value ? `${player.position}${value.positionalRank}` : "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {player.adp.toFixed(1)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button 
                        size="sm" 
                        variant="secondary" 
                        className="font-bold text-xs"
                        data-testid={`draft-${player.playerId}`}
                        onClick={() => onDraft(player.playerId)}
                        disabled={disabled}
                      >
                        Draft
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
