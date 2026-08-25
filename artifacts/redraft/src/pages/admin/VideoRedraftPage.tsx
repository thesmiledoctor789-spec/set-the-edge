import { useState } from "react";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useSavedLeague } from "@/lib/league/leagueStore";
import {
  FLOCK_FIXED_LEAGUE_ID,
  isValidFlockFixedDraft,
} from "@/lib/historical/fixedFlockLeague";
import { VideoLaunchpad } from "@/components/admin/VideoLaunchpad";
import { VideoDraftRoom } from "@/components/admin/VideoDraftRoom";
import { VideoCompletionBoard } from "@/components/admin/VideoCompletionBoard";
import { deserializeDraft } from "@/lib/draft/serialization";

export function VideoRedraftPage() {
  const { status, isAdmin } = useAdminAccess();
  const savedLeague = useSavedLeague(FLOCK_FIXED_LEAGUE_ID);
  const [isOpen, setIsOpen] = useState(false);
  
  if (status === "loading") {
    return (
      <div className="flex items-center justify-center min-h-[100dvh] bg-background text-muted-foreground font-mono text-sm uppercase tracking-widest">
        Verifying Clearance...
      </div>
    );
  }
  if (status === "denied" || !isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[100dvh] bg-background text-destructive font-mono text-sm uppercase tracking-widest">
        Clearance Denied
      </div>
    );
  }

  const restoredDraft = savedLeague?.draft
    ? deserializeDraft(savedLeague.draft)
    : null;
  const draft = isValidFlockFixedDraft(restoredDraft) ? restoredDraft : null;

  return (
    <div className="min-h-[100dvh] bg-background text-foreground selection:bg-primary/30">
      {!isOpen || !draft ? (
        <VideoLaunchpad
          savedLeague={savedLeague}
          onOpen={() => setIsOpen(true)}
        />
      ) : draft.draftComplete ? (
        <VideoCompletionBoard draft={draft} onExit={() => setIsOpen(false)} />
      ) : (
        <VideoDraftRoom draft={draft} onExit={() => setIsOpen(false)} />
      )}
    </div>
  );
}
