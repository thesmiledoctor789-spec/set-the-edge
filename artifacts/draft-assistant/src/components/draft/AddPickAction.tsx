import { useState, useRef, useEffect } from "react";
import { useDraft } from "@/context/DraftContext";
import { DraftPickPosition } from "@workspace/api-client-react/schemas";
import { Undo2, Plus, Search, X } from "lucide-react";
import { getPositionColorClass } from "@/lib/utils";
import { useAdpData, type AdpPlayer } from "@/hooks/use-draft-api";

function positionToPickPosition(pos: string): DraftPickPosition | null {
  const map: Record<string, DraftPickPosition> = {
    QB: DraftPickPosition.QB,
    RB: DraftPickPosition.RB,
    WR: DraftPickPosition.WR,
    TE: DraftPickPosition.TE,
  };
  return map[pos] ?? null;
}

export function AddPickAction() {
  const { addPick, undoLastPick, state } = useDraft();
  const { data: adpResponse } = useAdpData();
  const [query, setQuery] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const players: AdpPlayer[] = adpResponse?.players ?? [];

  const filtered = query.length >= 2
    ? players
        .filter(p => p.name.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 8)
    : [];

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
        inputRef.current && !inputRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const handleQuickPick = (player: AdpPlayer) => {
    const pos = positionToPickPosition(player.position);
    if (!pos) return;
    addPick(pos, player.name);
    setQuery("");
    setShowDropdown(false);
  };

  const handlePositionPick = (pos: DraftPickPosition) => {
    addPick(pos, query.trim() || undefined);
    setQuery("");
    setShowDropdown(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && filtered.length > 0) {
      e.preventDefault();
      handleQuickPick(filtered[0]);
    }
    if (e.key === "Escape") {
      setShowDropdown(false);
    }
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
    <div className="glass-panel rounded-2xl p-5 border-primary/20 relative z-10">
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
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input 
          ref={inputRef}
          type="text"
          placeholder="Search player name (optional)"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShowDropdown(true);
          }}
          onFocus={() => query.length >= 2 && setShowDropdown(true)}
          onKeyDown={handleKeyDown}
          className="w-full bg-background border border-border rounded-xl py-3 pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all"
        />
        {query && (
          <button
            onClick={() => { setQuery(""); setShowDropdown(false); inputRef.current?.focus(); }}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {showDropdown && filtered.length > 0 && (
          <div 
            ref={dropdownRef}
            className="absolute z-[200] top-full mt-1 left-0 right-0 bg-card border border-border rounded-xl shadow-2xl overflow-hidden"
          >
            {filtered.map((player, idx) => {
              const pos = positionToPickPosition(player.position);
              return (
                <div
                  key={player.name}
                  className={`flex items-center justify-between px-3 py-2.5 cursor-pointer transition-colors border-b border-border/30 last:border-0 ${idx === 0 ? "bg-primary/5" : "hover:bg-secondary/50"}`}
                  onClick={() => handleQuickPick(player)}
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <span className={`text-xs font-bold w-6 text-center shrink-0 ${getPositionColorClass(player.position, false)}`}>
                      {player.position}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">{player.name}</p>
                      <p className="text-xs text-muted-foreground">{player.team ?? "N/A"}</p>
                    </div>
                    {player.rank > 0 && (
                      <span className="text-[10px] font-bold text-muted-foreground/60 ml-auto mr-2 shrink-0">
                        ADP {player.rank}
                      </span>
                    )}
                  </div>
                  {pos && (
                    <span className={`text-xs px-2.5 py-1 rounded-lg font-bold shrink-0 ml-1 ${getPositionColorClass(player.position, true)}`}>
                      + {player.position}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="grid grid-cols-4 gap-2">
        {(Object.values(DraftPickPosition) as DraftPickPosition[]).filter(p => p !== 'K').map((pos) => (
          <button
            key={pos}
            data-testid={`btn-pick-${pos}`}
            onClick={() => handlePositionPick(pos)}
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
        Search + Enter to log by name · or tap position to log instantly
      </p>
    </div>
  );
}
