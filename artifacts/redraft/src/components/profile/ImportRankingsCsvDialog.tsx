// Import-rankings-from-CSV dialog.
//
// Lets the user drive live draft recommendations off their OWN rankings: a
// .csv file upload OR a paste-text fallback, a preview (matched count + the
// unmatched names), then Apply. Apply hands the imported order to the caller,
// which SETS the profile ranking order via the existing store path — so the
// result persists exactly like a manual drag-reorder (only set-signal
// deviations persist; the scoring engines are untouched).
import { useMemo, useRef, useState } from "react";
import { FileUp, Upload } from "lucide-react";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import {
  parseRankingsCsv,
  type BasePlayerRow,
} from "@/lib/profile/rankingsCsv";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface Props {
  /** Called with the imported order (matched playerIds, CSV order). The caller
   *  merges remaining players and persists via setRanking. */
  onApply: (orderedPlayerIds: string[]) => void;
}

const BASE: BasePlayerRow[] = MOCK_PLAYERS.map((p) => ({
  playerId: p.playerId,
  name: p.name,
  position: p.position,
  nflTeam: p.nflTeam,
}));

export function ImportRankingsCsvDialog({ onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(
    () => (csv.trim() ? parseRankingsCsv(csv, BASE) : null),
    [csv],
  );
  const canApply = parsed !== null && parsed.matched > 0;

  const reset = () => {
    setCsv("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsv(String(reader.result ?? ""));
    reader.readAsText(file);
  };

  const handleApply = () => {
    if (!parsed || !canApply) return;
    onApply(parsed.orderedPlayerIds);
    setOpen(false);
    reset();
  };

  const nameById = useMemo(
    () => new Map(MOCK_PLAYERS.map((p) => [p.playerId, p.name])),
    [],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <Button
        variant="outline"
        size="sm"
        data-testid="rankings-import-csv-open"
        onClick={() => setOpen(true)}
      >
        <FileUp className="h-3.5 w-3.5 mr-1.5" /> Import CSV
      </Button>
      <DialogContent className="max-w-lg" data-testid="rankings-import-csv-dialog">
        <DialogHeader>
          <DialogTitle className="font-display flex items-center gap-2">
            <Upload className="h-4 w-4 text-primary" /> Import rankings from CSV
          </DialogTitle>
          <DialogDescription>
            Upload a .csv or paste your rankings. Sets your ranking order for the
            players you name — everyone else keeps their current order. This
            persists like manual reordering and drives live recommendations.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider font-bold text-muted-foreground">
              CSV file
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".csv"
              data-testid="rankings-import-csv-file"
              className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm file:font-bold file:text-foreground hover:file:bg-secondary/70"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider font-bold text-muted-foreground">
              …or paste CSV text
            </p>
            <textarea
              data-testid="rankings-import-csv-text"
              className="w-full h-32 rounded-xl border border-border bg-background p-3 text-xs font-mono"
              placeholder={"rank,name\n1,Ja'Marr Chase\n2,Bijan Robinson\n3,Jahmyr Gibbs"}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
            />
            <p className="text-[11px] text-muted-foreground font-mono">
              Columns: name (or player/playerId). Optional: rank, position, team.
            </p>
          </div>

          {parsed && (
            <div
              className="rounded-xl border border-border/50 bg-secondary/20 p-3 space-y-1.5 text-sm"
              data-testid="rankings-import-csv-preview"
            >
              <p className="font-bold">
                {parsed.matched} matched player
                {parsed.matched === 1 ? "" : "s"}
                {parsed.unmatched.length > 0 &&
                  ` · ${parsed.unmatched.length} unmatched (skipped)`}
              </p>
              {parsed.matched > 0 && (
                <p className="text-xs text-muted-foreground font-mono">
                  {parsed.orderedPlayerIds
                    .slice(0, 5)
                    .map((id) => nameById.get(id) ?? id)
                    .join(", ")}
                  {parsed.matched > 5 ? ", …" : ""}
                </p>
              )}
              {parsed.unmatched.length > 0 && (
                <p
                  className="text-xs text-muted-foreground"
                  data-testid="rankings-import-csv-unmatched"
                >
                  Unmatched: {parsed.unmatched.slice(0, 10).join(", ")}
                  {parsed.unmatched.length > 10 ? ", …" : ""}
                </p>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(false);
              reset();
            }}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="font-bold"
            data-testid="rankings-import-csv-apply"
            disabled={!canApply}
            onClick={handleApply}
          >
            Apply {parsed?.matched ?? 0} ranking
            {(parsed?.matched ?? 0) === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
