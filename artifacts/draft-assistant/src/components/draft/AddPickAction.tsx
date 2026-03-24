import { useState } from "react";
import { useDraft } from "@/context/DraftContext";
import { DraftPickPosition } from "@workspace/api-client-react/schemas";
import { Undo2, Plus, UserCircle } from "lucide-react";
import { getPositionColorClass } from "@/lib/utils";

export function AddPickAction() {
  const { addPick, undoLastPick, state } = useDraft();
  const [playerName, setPlayerName] = useState("");

  const handlePick = (pos: DraftPickPosition) => {
    addPick(pos, playerName.trim() || undefined);
    setPlayerName(""); // reset for speed
  };

  const isComplete = state.picks.length >= state.totalRounds;

  if (isComplete) {
    return (
      <div className="glass-panel rounded-2xl p-6 text-center border-success/30 bg-success/5">
        <h3 className="text-xl font-display font-bold text-success mb-2">Draft Complete</h3>
        <p className="text-sm text-muted-foreground">You have completed all {state.totalRounds} rounds.</p>
        <button 
          onClick={undoLastPick}
          className="mt-4 flex items-center justify-center gap-2 w-full py-2 bg-secondary text-foreground rounded-lg hover:bg-secondary/80 transition-colors"
        >
          <Undo2 className="w-4 h-4" /> Undo Last Pick
        </button>
      </div>
    );
  }

  return (
    <div className="glass-panel rounded-2xl p-5 border-primary/20">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-display font-semibold flex items-center gap-2">
          <Plus className="w-5 h-5 text-primary" /> Log Your Pick
        </h3>
        {state.picks.length > 0 && (
          <button 
            onClick={undoLastPick}
            className="text-xs flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded-md hover:bg-secondary"
          >
            <Undo2 className="w-3 h-3" /> Undo
          </button>
        )}
      </div>

      <div className="relative mb-4">
        <UserCircle className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
        <input 
          type="text" 
          placeholder="Player Name (Optional)" 
          value={playerName}
          onChange={(e) => setPlayerName(e.target.value)}
          className="w-full bg-background border border-border rounded-xl py-3 pl-10 pr-4 text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // If they hit enter, we need to know position. Since we don't, do nothing or show toast.
              // Fast workflow: They type name, click position button.
            }
          }}
        />
      </div>

      <div className="grid grid-cols-4 gap-2">
        {(Object.values(DraftPickPosition) as DraftPickPosition[]).filter(p => p !== 'K').map((pos) => (
          <button
            key={pos}
            onClick={() => handlePick(pos)}
            className={`
              relative overflow-hidden py-4 rounded-xl font-display font-bold text-xl
              transition-all duration-200 active:scale-95 shadow-md hover:shadow-lg
              ${getPositionColorClass(pos, true)}
              hover:brightness-110
            `}
          >
            <div className="absolute inset-0 bg-gradient-to-t from-black/20 to-transparent"></div>
            <span className="relative z-10">{pos}</span>
          </button>
        ))}
      </div>
      <p className="text-[10px] text-center text-muted-foreground mt-3 uppercase tracking-wider font-semibold">
        Draft clock is 30s. Click position to instantly save.
      </p>
    </div>
  );
}
