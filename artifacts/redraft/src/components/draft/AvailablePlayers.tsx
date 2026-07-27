import { useState } from "react";
import { Draft, Player } from "@/lib/draft/models";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Search } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface AvailablePlayersProps {
  players: Player[];
  onDraft: (playerId: string) => void;
  disabled: boolean;
}

export function AvailablePlayers({ players, onDraft, disabled }: AvailablePlayersProps) {
  const [search, setSearch] = useState("");

  const filteredPlayers = players.filter(p => 
    p.name.toLowerCase().includes(search.toLowerCase())
  );

const getPositionColor = (pos: string) => {
    switch(pos.toUpperCase()) {
      case 'QB': return 'text-pos-qb';
      case 'RB': return 'text-pos-rb';
      case 'WR': return 'text-pos-wr';
      case 'TE': return 'text-pos-te';
      default: return 'text-muted-foreground';
    }
  };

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
              <TableHead className="w-[60px]">Pos</TableHead>
              <TableHead className="w-[70px]">Team</TableHead>
              <TableHead className="w-[70px]">ADP</TableHead>
              <TableHead className="w-[80px] text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredPlayers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center h-24 text-muted-foreground">
                  No players found
                </TableCell>
              </TableRow>
            ) : (
              filteredPlayers.map((player) => (
                <TableRow key={player.playerId} className="hover:bg-secondary/20">
                  <TableCell>
                    <div className="font-bold text-sm">{player.name}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">Bye {player.byeWeek}</div>
                  </TableCell>
                  <TableCell>
                    <span className={`text-xs font-semibold uppercase tracking-wide ${getPositionColor(player.position)}`}>
                      {player.position}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {player.nflTeam}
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
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
