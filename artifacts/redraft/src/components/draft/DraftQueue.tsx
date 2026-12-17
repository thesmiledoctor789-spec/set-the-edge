// Draft Queue — a user-managed shortlist. Drag to reorder, remove, and
// draft directly. Drafted players drop out automatically (the parent
// filters queue ids against available players).
import { useState } from "react";
import type { Player } from "@/lib/draft/models";
import type { PlayerPreference } from "@/lib/profile/draftProfileModels";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { useCompleteRankMap } from "@/lib/profile/draftProfileStore";
import { Button } from "@/components/ui/button";
import { GripVertical, ListPlus, Lightbulb, X } from "lucide-react";

export interface QueueEntry {
  player: Player;
  pref: PlayerPreference | undefined;
  isRecommendation: boolean;
}

interface DraftQueueProps {
  entries: QueueEntry[];
  onReorder: (orderedIds: string[]) => void;
  onRemove: (playerId: string) => void;
  onDraft: (playerId: string) => void;
  onSelectPlayer: (playerId: string) => void;
  canDraft: boolean;
  compact: boolean;
}

export function DraftQueue({
  entries,
  onReorder,
  onRemove,
  onDraft,
  onSelectPlayer,
  canDraft,
  compact,
}: DraftQueueProps) {
  const [dragId, setDragId] = useState<string | null>(null);
  // Complete user rank (every player has one) reconciled against the pool.
  const rankMap = useCompleteRankMap(MOCK_PLAYERS);

  const moveTo = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = entries.map((e) => e.player.playerId);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, dragId);
    onReorder(ids);
  };

  return (
    <div className="flex flex-col bg-background border border-border/50 rounded-xl overflow-hidden glass-panel">
      <div className="px-4 py-3 border-b border-border/50 bg-background/50 flex items-center gap-2">
        <ListPlus className="w-4 h-4 text-primary" />
        <h3 className="font-display font-bold">My Queue</h3>
        <span className="text-xs text-muted-foreground font-mono ml-auto">
          {entries.length}
        </span>
      </div>
      {entries.length === 0 ? (
        <p
          className="px-4 py-6 text-sm text-muted-foreground"
          data-testid="queue-empty"
        >
          Queue players from the table to build a shortlist. Drafted players
          are removed automatically.
        </p>
      ) : (
        <ul className="divide-y divide-border/40" data-testid="draft-queue">
          {entries.map(({ player, pref, isRecommendation }, i) => (
            <li
              key={player.playerId}
              draggable
              onDragStart={() => setDragId(player.playerId)}
              onDragEnd={() => setDragId(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                moveTo(player.playerId);
                setDragId(null);
              }}
              className={`flex items-center gap-2 px-3 ${compact ? "py-1.5" : "py-2.5"} ${
                dragId === player.playerId ? "opacity-50" : ""
              } hover:bg-secondary/20`}
              data-testid={`queue-item-${player.playerId}`}
            >
              <GripVertical className="w-4 h-4 text-muted-foreground/60 cursor-grab shrink-0" />
              <span className="text-xs font-mono text-muted-foreground w-4 shrink-0">
                {i + 1}
              </span>
              <button
                className="flex-1 min-w-0 text-left group"
                onClick={() => onSelectPlayer(player.playerId)}
              >
                <span className="font-bold text-sm truncate group-hover:text-primary transition-colors">
                  {player.name}
                </span>
                <span
                  className={`ml-2 text-xs font-bold uppercase text-pos-${player.position.toLowerCase()}`}
                >
                  {player.position}
                </span>
                {pref?.favorite && <span className="ml-1.5 text-xs">⭐</span>}
                {isRecommendation && (
                  <Lightbulb
                    className="inline-block w-3.5 h-3.5 ml-1.5 text-primary"
                    data-testid={`queue-rec-${player.playerId}`}
                  />
                )}
                <span className="ml-2 text-[11px] font-mono text-muted-foreground">
                  {pref?.tier !== undefined && `T${pref.tier}`}
                  {pref?.tier !== undefined &&
                    rankMap.get(player.playerId) !== undefined &&
                    " · "}
                  {rankMap.get(player.playerId) !== undefined &&
                    `Rk ${rankMap.get(player.playerId)}`}
                </span>
              </button>
              <Button
                variant="secondary"
                size="sm"
                className="h-8 px-3 text-xs font-bold shrink-0"
                data-testid={`queue-draft-${player.playerId}`}
                onClick={() => onDraft(player.playerId)}
                disabled={!canDraft}
              >
                Draft
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 shrink-0 text-muted-foreground hover:text-destructive"
                data-testid={`queue-remove-${player.playerId}`}
                onClick={() => onRemove(player.playerId)}
                aria-label={`Remove ${player.name} from queue`}
              >
                <X className="w-4 h-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
