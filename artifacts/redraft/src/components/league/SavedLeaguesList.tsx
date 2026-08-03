// Saved league library — pick up a league you set up earlier, or delete it.
import { Trash2, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  deleteSavedLeague,
  useSavedLeagues,
  type SavedLeague,
} from "@/lib/league/leagueStore";
import { deleteProfileForLeague } from "@/lib/profile/draftProfileStore";

interface SavedLeaguesListProps {
  onOpen: (saved: SavedLeague) => void;
}

export function SavedLeaguesList({ onOpen }: SavedLeaguesListProps) {
  const leagues = useSavedLeagues();
  if (leagues.length === 0) return null;

  return (
    <div className="w-full max-w-3xl space-y-3" data-testid="saved-leagues">
      <h3 className="font-display font-bold text-foreground flex items-center gap-2">
        <Trophy className="h-4 w-4 text-primary" />
        Your Leagues
      </h3>
      <div className="grid gap-2">
        {leagues.map((saved) => (
          <div
            key={saved.id}
            data-testid={`saved-league-${saved.id}`}
            className="flex items-center gap-3 rounded-xl border border-border/50 bg-card px-4 py-3 hover:border-primary/40 transition-colors"
          >
            <button
              className="flex-1 min-w-0 text-left"
              data-testid={`open-league-${saved.id}`}
              onClick={() => onOpen(saved)}
            >
              <p className="font-bold truncate">{saved.league.name}</p>
              <p className="text-xs text-muted-foreground">
                {saved.league.size} teams · {saved.league.scoring}
                {saved.league.superflex ? " · Superflex" : ""} · saved{" "}
                {new Date(saved.updatedAt).toLocaleDateString()}
              </p>
            </button>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              onClick={() => onOpen(saved)}
            >
              Open
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="shrink-0 text-muted-foreground hover:text-destructive"
              data-testid={`delete-league-${saved.id}`}
              onClick={() => {
                if (
                  confirm(
                    `Delete "${saved.league.name}" and its Draft Profile? This cannot be undone.`,
                  )
                ) {
                  deleteSavedLeague(saved.id);
                  deleteProfileForLeague(saved.id);
                }
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
