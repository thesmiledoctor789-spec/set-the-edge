import React from "react";
import { LeagueOverviewRoster, LeagueTeam } from "@workspace/api-client-react";
import { Badge } from "@/components/ui/badge";

interface TeamRosterProps {
  roster: LeagueOverviewRoster;
  team?: LeagueTeam | null;
  compact?: boolean;
  onViewFull?: () => void;
}

export function TeamRoster({ roster, team, compact, onViewFull }: TeamRosterProps) {
  const matchedPlayerIds = new Set<string>();
  
  const starterSlots = roster.slots.map(slot => {
    const player = roster.players.find(p => 
      (slot.playerId && p.id === slot.playerId) || 
      (slot.providerPlayerId && p.providerPlayerId === slot.providerPlayerId)
    );
    if (player) matchedPlayerIds.add(player.id);
    return { slot, player };
  });

  const remainingPlayers = roster.players.filter(p => !matchedPlayerIds.has(p.id));
  
  const bench = remainingPlayers.filter(p => p.rosterStatus === "BENCH");
  const ir = remainingPlayers.filter(p => p.rosterStatus === "IR");
  const taxi = remainingPlayers.filter(p => p.rosterStatus === "TAXI");
  const unassigned = remainingPlayers.filter(p => !["BENCH", "IR", "TAXI"].includes(p.rosterStatus));

  const renderPlayerInfo = (player: typeof roster.players[0]) => (
    <div key={player.id} className="flex-1 flex justify-between items-center ml-2 overflow-hidden">
      <div className="font-medium truncate">
        {player.displayName || player.providerPlayerId || "Unknown Player"}
        {player.nflTeam && <span className="text-muted-foreground text-xs ml-2">{player.nflTeam}</span>}
        {player.position && <span className="text-muted-foreground text-xs ml-1">- {player.position}</span>}
      </div>
    </div>
  );

  const renderSlot = (slotObj: typeof starterSlots[0]) => {
    const { slot, player } = slotObj;
    const hasId = slot.playerId || slot.providerPlayerId;
    
    return (
      <div key={slot.slotIndex} className="flex items-center p-2 text-sm border-b last:border-0 hover:bg-muted/30 transition-colors">
        <div className="w-12 font-semibold text-xs text-muted-foreground shrink-0 truncate" title={slot.slotName || ""}>
          {slot.slotName || "-"}
        </div>
        {player ? (
          renderPlayerInfo(player)
        ) : hasId ? (
          <div className="flex-1 ml-2 text-muted-foreground font-mono text-xs truncate">
            ID: {slot.providerPlayerId || slot.playerId}
          </div>
        ) : (
          <div className="flex-1 ml-2 text-muted-foreground italic text-xs">
            Empty
          </div>
        )}
      </div>
    );
  };

  const renderNonStarterRow = (player: typeof roster.players[0], fallbackLabel: string) => (
    <div key={player.id} className="flex items-center p-2 text-sm border-b last:border-0 hover:bg-muted/30 transition-colors">
       <div className="w-12 font-semibold text-[10px] text-muted-foreground shrink-0 uppercase tracking-wider truncate" title={player.rosterStatus}>
          {fallbackLabel}
       </div>
       {renderPlayerInfo(player)}
    </div>
  );

  return (
    <div className="rounded-xl border bg-card overflow-hidden flex flex-col">
      <div className="p-4 border-b bg-muted/10 flex justify-between items-center">
        <div className="truncate pr-4">
          <h3 className="font-bold text-lg truncate">{team?.name || "Unknown Team"}</h3>
          {team?.managerName && <p className="text-sm text-muted-foreground truncate">Managed by {team.managerName}</p>}
        </div>
        <div className="text-right flex flex-col items-end gap-1 shrink-0">
          <Badge variant="outline" className="text-xs">
            {roster.players.length} Players
          </Badge>
          {compact && onViewFull && (
            <button onClick={onViewFull} className="text-xs text-primary hover:underline font-medium">
              View Full Roster
            </button>
          )}
        </div>
      </div>
      
      <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-0 divide-y ${compact ? '' : 'md:divide-y-0 md:divide-x'}`}>
        <div>
          <div className="bg-muted/30 px-3 py-1.5 text-xs font-semibold border-b">Starters</div>
          <div className="flex flex-col">
            {starterSlots.map(renderSlot)}
            {starterSlots.length === 0 && <div className="p-3 text-sm text-muted-foreground italic text-center border-b">No starter slots</div>}
          </div>
        </div>
        
        {(!compact || bench.length > 0 || ir.length > 0 || taxi.length > 0 || unassigned.length > 0) && (
          <div>
            {(!compact || bench.length > 0) && (
              <>
                <div className={`bg-muted/30 px-3 py-1.5 text-xs font-semibold border-b ${compact ? 'border-t' : 'border-t md:border-t-0'}`}>Bench</div>
                <div className="flex flex-col">
                  {bench.map(p => renderNonStarterRow(p, "BN"))}
                  {bench.length === 0 && <div className="p-3 text-sm text-muted-foreground italic text-center border-b last:border-0">No bench players</div>}
                </div>
              </>
            )}
            
            {(!compact || taxi.length > 0) && taxi.length > 0 && (
              <>
                <div className="bg-muted/30 px-3 py-1.5 text-xs font-semibold border-y">Taxi Squad</div>
                <div className="flex flex-col">
                  {taxi.map(p => renderNonStarterRow(p, "TAXI"))}
                </div>
              </>
            )}
            
            {(!compact || ir.length > 0) && ir.length > 0 && (
              <>
                <div className="bg-muted/30 px-3 py-1.5 text-xs font-semibold border-y">Injured Reserve</div>
                <div className="flex flex-col">
                  {ir.map(p => renderNonStarterRow(p, "IR"))}
                </div>
              </>
            )}
            
            {(!compact || unassigned.length > 0) && unassigned.length > 0 && (
              <>
                <div className="bg-muted/30 px-3 py-1.5 text-xs font-semibold border-y">Unassigned</div>
                <div className="flex flex-col">
                  {unassigned.map(p => renderNonStarterRow(p, p.rosterStatus || "UNK"))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
