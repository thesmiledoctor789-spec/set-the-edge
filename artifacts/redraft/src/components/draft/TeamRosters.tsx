import { Team } from "@/lib/draft/models";
import { League } from "@/lib/league";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";

interface TeamRostersProps {
  teams: Team[];
  leagueSettings: League;
  currentTeamOnClock: string | null;
}

export function TeamRosters({ teams, leagueSettings, currentTeamOnClock }: TeamRostersProps) {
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
      <div className="p-4 border-b border-border/50 bg-background/50">
        <h3 className="font-display font-bold text-lg">Team Rosters</h3>
      </div>
      
      <ScrollArea className="flex-1 p-4 custom-scrollbar">
        <div className="flex flex-col gap-4">
          {teams.map((team) => {
            const isOnClock = currentTeamOnClock === team.id;
            return (
              <Card 
                key={team.id} 
                className={`overflow-hidden transition-all duration-300 ${isOnClock ? 'border-primary ring-1 ring-primary/50 shadow-[0_0_15px_rgba(var(--primary),0.15)]' : 'border-border/50'}`}
              >
                <CardHeader className={`py-3 px-4 ${isOnClock ? 'bg-primary/10' : 'bg-secondary/30'} flex flex-row items-center justify-between space-y-0`}>
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-sm font-bold flex items-center gap-2">
                      {team.name}
                      {team.isUserTeam && <Badge variant="default" className="text-[10px] h-4 px-1">YOU</Badge>}
                    </CardTitle>
                  </div>
                  <div className="text-xs font-mono text-muted-foreground">
                    Slot {team.draftSlot}
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {team.roster.length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted-foreground">
                      No players drafted
                    </div>
                  ) : (
                    <div className="divide-y divide-border/30">
                      {team.roster.map((player, i) => (
                        <div key={player.playerId} className="px-4 py-2 flex items-center justify-between text-sm">
                          <div className="flex items-center gap-2">
                            <span className="text-muted-foreground text-xs font-mono w-4">{i + 1}.</span>
                            <span className="font-medium">{player.name}</span>
                          </div>
                          <span className={`text-[10px] font-bold uppercase ${getPositionColor(player.position)}`}>
                            {player.position}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
