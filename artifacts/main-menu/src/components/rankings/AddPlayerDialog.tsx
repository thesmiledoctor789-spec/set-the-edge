import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetRankingPublicationStatusQueryKey, getGetRankingSetQueryKey, type SearchRankingPlayerCandidatesPosition, type RankingPlayerCandidate, type RankingSetResponse } from "@workspace/api-client-react";
import { AlertCircle, Search, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { errorStatus, useAddRankingPlayer, usePlayerCandidates } from "./ranking-history-api";
import { getPositionColorClass, getInitials } from "./PlayerRow";

interface Props {
  setId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expectedRevision: number;
  existingIds: ReadonlySet<string>;
  editsBlocked: boolean;
  onStaleRevision?: () => void;
  onAdded?: (canonicalPlayerId: string) => void;
}

type Pos = SearchRankingPlayerCandidatesPosition | "";
const POSITIONS: SearchRankingPlayerCandidatesPosition[] = ["QB", "RB", "WR", "TE"];

export function AddPlayerDialog({ setId, open, onOpenChange, expectedRevision, existingIds, editsBlocked, onStaleRevision, onAdded }: Props) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [position, setPosition] = useState<Pos>("");
  const [query, setQuery] = useState<{ name: string; position: Pos }>({ name: "", position: "" });
  const [chosen, setChosen] = useState<RankingPlayerCandidate | null>(null);
  const candidates = usePlayerCandidates(setId, open ? query.name : "", query.position);
  const add = useAddRankingPlayer();

  const close = (value: boolean) => {
    onOpenChange(value);
    if (!value) { setChosen(null); add.reset(); }
  };

  const confirmAdd = async () => {
    if (!chosen || editsBlocked) return;
    try {
      const response = await add.mutateAsync({ id: setId, data: { canonicalPlayerId: chosen.canonicalPlayerId, expectedRevision } });
      // Server appends; existing order, tiers and notes come back unchanged.
      queryClient.setQueryData<RankingSetResponse>(getGetRankingSetQueryKey(setId), response);
      void queryClient.invalidateQueries({ queryKey: getGetRankingPublicationStatusQueryKey(setId) });
      const id = chosen.canonicalPlayerId;
      setChosen(null);
      setName(""); setQuery({ name: "", position: "" });
      onOpenChange(false);
      onAdded?.(id);
    } catch (error) {
      const code = errorStatus(error);
      if (code === 409 || code === 412) onStaleRevision?.();
    }
  };

  const list = candidates.data?.candidates ?? [];
  const addStatus = errorStatus(add.error);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-hidden p-0 flex flex-col">
        <DialogHeader className="border-b border-border/50 px-5 py-4">
          <DialogTitle className="flex items-center gap-2 font-display"><UserPlus className="h-4 w-4 text-primary" aria-hidden="true" />Add a player</DialogTitle>
          <DialogDescription className="text-xs">Search by name and position. The player is added to the bottom of your ranking, unassigned; nothing else moves.</DialogDescription>
        </DialogHeader>
        <form className="flex gap-2 px-5 pt-4" onSubmit={e => { e.preventDefault(); setChosen(null); add.reset(); setQuery({ name: name.trim(), position }); }}>
          <Input aria-label="Player name" placeholder="Player name" value={name} onChange={e => setName(e.target.value)} className="flex-1" autoFocus />
          <select aria-label="Position" value={position} onChange={e => setPosition(e.target.value as Pos)}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary">
            <option value="" disabled>Position</option>
            {POSITIONS.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <Button type="submit" size="sm" className="h-9" disabled={name.trim().length < 2 || !position}><Search className="mr-1 h-3.5 w-3.5" />Search</Button>
        </form>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {!query.name ? (
            <p className="text-xs text-muted-foreground">Enter at least two letters of a name and choose a position.</p>
          ) : candidates.isLoading ? (
            <div className="space-y-2" aria-label="Searching"><Skeleton className="h-11" /><Skeleton className="h-11" /></div>
          ) : candidates.isError ? (
            <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
              <AlertCircle className="h-4 w-4" /> Search failed.
              <Button size="sm" variant="outline" className="h-7" onClick={() => void candidates.refetch()}>Retry</Button>
            </div>
          ) : list.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No exact match for “{query.name}”{query.position && ` at ${query.position}`}. Check spelling or try another position.</p>
          ) : (
            <>
              {candidates.data?.ambiguous && (
                <p className="mb-2 text-xs text-amber-400">Several players match. Compare team and IDs, then choose the right one.</p>
              )}
              <ul className="space-y-1.5" aria-label="Matching players">
                {list.map(c => {
                  const already = existingIds.has(c.canonicalPlayerId);
                  const isChosen = chosen?.canonicalPlayerId === c.canonicalPlayerId;
                  return (
                    <li key={c.canonicalPlayerId}>
                      <button type="button" disabled={already} aria-pressed={isChosen} onClick={() => setChosen(c)}
                        className={`flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${isChosen ? "border-primary bg-primary/10" : "border-border/50 hover:bg-muted/40"}`}>
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border/50 bg-card text-[10px] font-semibold text-muted-foreground" aria-hidden="true">{getInitials(c.playerName)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{c.playerName}</span>
                          <span className="block text-[10px] text-muted-foreground tabular-nums">
                            Sleeper {c.sleeperId} · ESPN {c.espnId ?? "none"} · ID {c.canonicalPlayerId}
                          </span>
                        </span>
                        <span className={`rounded-sm border px-1.5 py-0.5 text-[10px] font-bold ${getPositionColorClass(c.position)}`}>{c.position}</span>
                        <span className="w-9 text-right text-[11px] uppercase text-muted-foreground">{c.team ?? "FA"}</span>
                        {already && <span className="text-[10px] text-muted-foreground">Ranked</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        <div className="border-t border-border/50 px-5 py-3">
          {candidates.data?.warnings?.map(w => <p key={w} className="mb-2 text-[11px] text-amber-400">{w}</p>)}
          {chosen && (
            <p className="mb-2 text-[11px] text-muted-foreground">Photo and stats appear only where a provider match exists; otherwise the player view shows them as unavailable.</p>
          )}
          {editsBlocked && <p className="mb-2 text-xs text-amber-400">Finish saving your current edits before adding a player.</p>}
          {add.isError && (
            <p role="alert" className="mb-2 text-xs text-destructive">
              {addStatus === 409 || addStatus === 412 ? "Your ranking changed since this loaded. The latest version is loading; try again." : "Couldn't add this player. Your ranking is unchanged."}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => close(false)}>Cancel</Button>
            <Button size="sm" disabled={!chosen || editsBlocked || add.isPending} onClick={() => void confirmAdd()}>
              {add.isPending ? "Adding…" : chosen ? `Add ${chosen.playerName}` : "Choose a player"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
