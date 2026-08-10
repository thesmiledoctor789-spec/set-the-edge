// Stand-alone pop-out window for the visual draft board. Read-only: state is
// streamed from the draft room window over a BroadcastChannel and re-renders
// live as picks are made. If no draft room is open, shows a waiting state.
import { useEffect, useState } from "react";
import { LayoutGrid } from "lucide-react";
import type { Draft } from "@/lib/draft/models";
import { subscribeToBoard } from "@/lib/draft/boardChannel";
import { DraftBoardGrid } from "@/components/draft/DraftBoardGrid";
import { BrandLogo, BrandWordmark } from "@workspace/brand";

export default function BoardPopout() {
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    document.title = "DraftIQu — Draft Board";
    return subscribeToBoard(setDraft);
  }, []);

  return (
    <div className="min-h-screen bg-background flex flex-col" data-testid="board-popout">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border/50 bg-background/90 px-4">
        <BrandLogo className="h-6 w-6 shrink-0" />
        <BrandWordmark className="font-display font-extrabold text-base tracking-tight text-foreground" />
        <span className="ml-2 rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-primary">
          Draft Board
        </span>
        <span className="ml-auto text-xs text-muted-foreground">
          Live view — picks appear as they happen
        </span>
      </header>
      <main className="flex-1 min-h-0 p-4">
        {draft ? (
          <div className="h-full min-h-0">
            <DraftBoardGrid draft={draft} fill />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <LayoutGrid className="h-10 w-10 text-muted-foreground/40" />
            <p className="font-display text-lg font-bold text-foreground">Waiting for a draft…</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Keep the DraftIQu draft room open in another window — the board
              appears here automatically once a draft is running.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
