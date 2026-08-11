// Tier List view — vertical tier-maker board (reference: classic tier list
// with colored tier labels on the left). Cards show the player's effective
// ranking (#) and are draggable between tier rows; within a row, cards
// sort by effective rank. Dropping on "Unassigned" clears the tier.
import { useMemo, useRef, useState } from "react";
import type { PlayerSeed } from "@/lib/draft/models";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";
import { cn } from "@/lib/utils";

const MAX_TIERS = 10;
const MIN_VISIBLE_TIERS = 5;

/** Tier label block colors, classic tier-maker scale. */
const TIER_COLORS = [
  "bg-[#e74c3c]", // 1
  "bg-[#e67e22]", // 2
  "bg-[#f1c40f]", // 3
  "bg-[#2ecc71]", // 4
  "bg-[#3498db]", // 5
  "bg-[#9b59b6]", // 6
  "bg-[#1abc9c]", // 7
  "bg-[#fd79a8]", // 8
  "bg-[#95a5a6]", // 9
  "bg-[#7f8c8d]", // 10
];

interface TierListViewProps {
  /** Full pool in effective (user) rank order; index+1 = displayed rank. */
  orderedPlayers: PlayerSeed[];
  profile: UserDraftProfile;
  onSetTier: (playerId: string, tier: number | undefined) => void;
}

export function TierListView({
  orderedPlayers,
  profile,
  onSetTier,
}: TierListViewProps) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropZone, setDropZone] = useState<number | 0 | null>(null); // 0 = unassigned
  // Synchronous drag session: the visual `dragId` update is deferred a tick
  // (Chrome cancels drags whose source re-renders during dragstart), so a
  // drag that ends first must invalidate the pending update.
  const dragRef = useRef<string | null>(null);
  const dragTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endDrag = () => {
    dragRef.current = null;
    if (dragTimerRef.current !== null) {
      clearTimeout(dragTimerRef.current);
      dragTimerRef.current = null;
    }
    setDragId(null);
    setDropZone(null);
  };

  const { tiers, unassigned, rankById } = useMemo(() => {
    const rankById = new Map<string, number>();
    orderedPlayers.forEach((p, i) => rankById.set(p.playerId, i + 1));
    const tiers = new Map<number, PlayerSeed[]>();
    const unassigned: PlayerSeed[] = [];
    for (const p of orderedPlayers) {
      const tier = profile.players[p.playerId]?.tier;
      if (tier !== undefined && tier >= 1 && tier <= MAX_TIERS) {
        if (!tiers.has(tier)) tiers.set(tier, []);
        tiers.get(tier)!.push(p);
      } else {
        unassigned.push(p);
      }
    }
    return { tiers, unassigned, rankById };
  }, [orderedPlayers, profile.players]);

  const maxUsedTier = Math.max(0, ...tiers.keys());
  // Always show one empty tier below the last used one so there's a target
  // to drag into.
  const visibleTiers = Math.min(
    MAX_TIERS,
    Math.max(MIN_VISIBLE_TIERS, maxUsedTier + 1),
  );

  const handleDrop = (tier: number | 0, sourceId?: string) => {
    const moved = sourceId || dragRef.current;
    if (moved) onSetTier(moved, tier === 0 ? undefined : tier);
    endDrag();
  };

  const zoneProps = (zone: number | 0) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDropZone((z) => (z === zone ? z : zone));
    },
    onDragLeave: () => setDropZone((z) => (z === zone ? null : z)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      handleDrop(zone, e.dataTransfer.getData("text/plain"));
    },
  });

  const card = (p: PlayerSeed) => (
    <div
      key={p.playerId}
      data-testid={`tier-card-${p.playerId}`}
      draggable
      onDragStart={(e) => {
        // Firefox requires dataTransfer data during dragstart; Chrome cancels
        // the drag if the source node re-renders synchronously (opacity class
        // below), so defer the state update one tick.
        e.dataTransfer.setData("text/plain", p.playerId);
        e.dataTransfer.effectAllowed = "move";
        const id = p.playerId;
        dragRef.current = id;
        dragTimerRef.current = setTimeout(() => {
          dragTimerRef.current = null;
          if (dragRef.current === id) setDragId(id);
        }, 0);
      }}
      onDragEnd={endDrag}
      className={cn(
        "flex flex-col items-center w-24 shrink-0 rounded-lg border border-border/60 bg-secondary/60 px-1.5 py-2 cursor-grab select-none transition-transform hover:scale-[1.04] hover:border-primary/50",
        dragId === p.playerId && "opacity-40",
        profile.players[p.playerId]?.fade && "opacity-60",
      )}
    >
      <div className="w-full flex items-baseline justify-between px-0.5">
        <span className="text-[11px] font-mono font-bold text-muted-foreground">
          {rankById.get(p.playerId)}.
        </span>
        <span
          className={`text-[10px] font-bold uppercase text-pos-${p.position.toLowerCase()}`}
        >
          {p.position}
        </span>
      </div>
      <span className="mt-1 w-full text-center text-[11px] font-display font-extrabold uppercase tracking-tight leading-tight truncate">
        {p.name.split(" ").slice(1).join(" ") || p.name}
        {profile.players[p.playerId]?.favorite && " ⭐"}
      </span>
      <span className="text-[10px] text-muted-foreground">{p.nflTeam}</span>
    </div>
  );

  return (
    <div className="space-y-3" data-testid="tier-list-view">
      <div className="rounded-xl border border-border/50 overflow-hidden divide-y divide-border/50">
        {Array.from({ length: visibleTiers }, (_, i) => i + 1).map((tier) => (
          <div
            key={tier}
            data-testid={`tier-row-${tier}`}
            className={cn(
              "flex items-stretch min-h-24 bg-card transition-colors",
              dropZone === tier && "bg-primary/10",
            )}
            {...zoneProps(tier)}
          >
            <div
              className={cn(
                "w-20 shrink-0 flex flex-col items-center justify-center text-black",
                TIER_COLORS[tier - 1],
              )}
            >
              <span className="font-display font-extrabold text-lg leading-none">
                Tier
              </span>
              <span className="font-display font-extrabold text-3xl leading-none">
                {tier}
              </span>
            </div>
            <div className="flex-1 flex flex-wrap gap-2 items-center p-2">
              {(tiers.get(tier) ?? []).map(card)}
              {(tiers.get(tier) ?? []).length === 0 && (
                <span className="text-xs text-muted-foreground/60 px-2">
                  Drag players here
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Unassigned pool */}
      <div
        data-testid="tier-unassigned"
        className={cn(
          "rounded-xl border border-dashed border-border/60 bg-card/50 p-3 transition-colors",
          dropZone === 0 && "bg-primary/10",
        )}
        {...zoneProps(0)}
      >
        <p className="text-xs uppercase tracking-wider font-bold text-muted-foreground mb-2">
          Unassigned. Drag onto a tier, or drop here to remove a tier.
        </p>
        <div className="flex flex-wrap gap-2 max-h-72 overflow-y-auto custom-scrollbar">
          {unassigned.map(card)}
        </div>
      </div>
    </div>
  );
}
