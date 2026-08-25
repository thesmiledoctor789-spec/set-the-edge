import { assignRosterSlots } from "@/lib/room/rosterSlots";
import { Draft } from "@/lib/draft/models";
import { JYNXZI_TEAM_ID } from "@/lib/historical/fixedFlockLeague";

export function VideoRoster({ draft }: { draft: Draft }) {
  const team = draft.teams.find(t => t.id === JYNXZI_TEAM_ID);
  if (!team) return null;
  const slots = assignRosterSlots(team.roster, draft.leagueSettings);

  return (
    <div className="flex-1 flex flex-col border border-border/50 rounded-xl bg-background/50 overflow-hidden glass-panel min-h-0 shadow-sm" data-testid="video-live-roster">
       <div className="bg-secondary/40 px-4 py-3 border-b border-border/50 shrink-0">
         <span className="text-foreground font-bold text-[10px] uppercase tracking-widest">Live Roster</span>
       </div>
       <div className="divide-y divide-border/30 overflow-auto custom-scrollbar">
         {slots.map((slot, i) => (
            <div key={i} className={`flex items-center px-4 py-2.5 gap-3 ${slot.bench ? "opacity-70 bg-secondary/10" : ""}`} data-testid={`video-roster-slot-${i}`}>
             <div className="w-10 text-[10px] font-black text-muted-foreground uppercase tracking-widest">{slot.label}</div>
             {slot.player ? (
               <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                 <div className="font-bold text-sm text-foreground truncate">{slot.player.name}</div>
                 <div className={`text-[10px] font-bold uppercase tracking-wider whitespace-nowrap text-pos-${slot.player.position.toLowerCase()}`}>
                   {slot.player.position}
                 </div>
               </div>
             ) : (
               <div className="flex-1 text-[10px] text-muted-foreground font-bold uppercase tracking-widest">Empty</div>
             )}
           </div>
         ))}
       </div>
    </div>
  )
}
