// Draft Archive — past drafts (mocks and league drafts) with inline rename,
// read-only pick review, and delete.
import { useState } from "react";
import { Archive, Check, ChevronDown, ChevronUp, Pencil, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  deleteArchivedDraft,
  renameArchivedDraft,
  useArchivedDrafts,
  type ArchivedDraft,
} from "@/lib/archive/draftArchiveStore";

function sourceBadge(source: ArchivedDraft["source"]): string {
  if (source === "sleeper-mock") return "Sleeper Mock";
  if (source === "mock") return "Mock";
  return "League";
}

function PickReview({ entry }: { entry: ArchivedDraft }) {
  const draft = entry.draft;
  const teamsById = new Map(draft.teams.map((t) => [t.id, t]));
  const rounds = new Map<number, typeof draft.draftHistory>();
  for (const pick of draft.draftHistory) {
    const list = rounds.get(pick.round) ?? [];
    list.push(pick);
    rounds.set(pick.round, list);
  }
  return (
    <div
      className="max-h-80 overflow-y-auto custom-scrollbar space-y-3 rounded-lg border border-border/40 bg-background/60 p-3"
      data-testid={`archive-picks-${entry.id}`}
    >
      {[...rounds.entries()]
        .sort(([a], [b]) => a - b)
        .map(([round, picks]) => (
          <div key={round}>
            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
              Round {round}
            </p>
            <div className="space-y-0.5">
              {picks.map((pick) => {
                const team = teamsById.get(pick.teamId);
                const isUser = team?.isUserTeam ?? false;
                return (
                  <div
                    key={pick.overallPick}
                    className={`flex items-center gap-2 rounded px-2 py-1 text-sm ${
                      isUser ? "bg-primary/10 border border-primary/30" : ""
                    }`}
                  >
                    <span className="w-10 shrink-0 text-xs text-muted-foreground tabular-nums">
                      {pick.round}.{String(pick.pickInRound).padStart(2, "0")}
                    </span>
                    <span className="font-medium truncate">{pick.player.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {pick.player.position}
                    </span>
                    <span className="ml-auto text-xs text-muted-foreground truncate max-w-[10rem]">
                      {team?.name ?? ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
    </div>
  );
}

function ArchiveRow({ entry }: { entry: ArchivedDraft }) {
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState(entry.name);
  const [expanded, setExpanded] = useState(false);

  const commitRename = () => {
    renameArchivedDraft(entry.id, nameDraft);
    setEditing(false);
  };

  return (
    <div
      className="rounded-xl border border-border/50 bg-card px-4 py-3 space-y-3"
      data-testid={`archived-draft-${entry.id}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex-1 min-w-[12rem]">
          {editing ? (
            <div className="flex items-center gap-1.5">
              <input
                className="flex-1 h-8 rounded-md border border-border bg-background px-2 text-sm"
                value={nameDraft}
                autoFocus
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") setEditing(false);
                }}
                data-testid={`archive-rename-input-${entry.id}`}
              />
              <Button size="icon" variant="ghost" className="h-8 w-8" onClick={commitRename} data-testid={`archive-rename-save-${entry.id}`}>
                <Check className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditing(false)} data-testid={`archive-rename-cancel-${entry.id}`}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="font-bold truncate">{entry.name}</p>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 shrink-0 text-muted-foreground"
                onClick={() => {
                  setNameDraft(entry.name);
                  setEditing(true);
                }}
                data-testid={`archive-rename-${entry.id}`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {sourceBadge(entry.source)} · {entry.size} teams · {entry.scoring} ·{" "}
            {entry.complete
              ? "complete"
              : `${entry.pickCount}/${entry.totalPicks} picks`}{" "}
            · {new Date(entry.createdAt).toLocaleDateString()}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => setExpanded((v) => !v)}
          data-testid={`archive-review-${entry.id}`}
        >
          {expanded ? (
            <ChevronUp className="h-4 w-4 mr-1" />
          ) : (
            <ChevronDown className="h-4 w-4 mr-1" />
          )}
          Review
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="shrink-0 text-muted-foreground hover:text-destructive"
          onClick={() => {
            if (confirm(`Delete "${entry.name}" from the archive? This cannot be undone.`))
              deleteArchivedDraft(entry.id);
          }}
          data-testid={`archive-delete-${entry.id}`}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      {expanded && <PickReview entry={entry} />}
    </div>
  );
}

export function DraftArchivePanel() {
  const drafts = useArchivedDrafts();
  if (drafts.length === 0) return null;

  return (
    <div className="w-full max-w-3xl space-y-3" data-testid="draft-archive">
      <h3 className="font-display font-bold text-foreground flex items-center gap-2">
        <Archive className="h-4 w-4 text-primary" />
        Draft Archive
      </h3>
      <div className="grid gap-2">
        {drafts.map((entry) => (
          <ArchiveRow key={entry.id} entry={entry} />
        ))}
      </div>
    </div>
  );
}
