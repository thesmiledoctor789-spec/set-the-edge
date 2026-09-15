// Stand-alone pop-out window for the visual draft board. Read-only: state is
// streamed from the draft room window over a BroadcastChannel and re-renders
// live as picks are made. If no draft room is open, shows a waiting state.
import { useEffect, useState } from "react";
import { LayoutGrid } from "lucide-react";
import type { Draft } from "@/lib/draft/models";
import { subscribeToBoard } from "@/lib/draft/boardChannel";
import { DraftBoardGrid } from "@/components/draft/DraftBoardGrid";
import { BrandHeader, BrandIdentity } from "@workspace/brand";
import { BetaBadge } from "@workspace/access";

export default function BoardPopout() {
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    document.title = "DraftIQu — Draft Board";
    return subscribeToBoard(setDraft);
  }, []);

  return (
    <div className="min-h-screen bg-background flex flex-col" data-testid="board-popout">
      <BrandHeader variant="compact" className="shrink-0">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <BrandIdentity
            variant="compact"
            wordmark="responsive"
            badge={<BetaBadge />}
          />
          <span className="shrink-0 rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-primary">
            Draft Board
          </span>
        </div>
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
          Live view — picks appear as they happen
        </span>
      </BrandHeader>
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
