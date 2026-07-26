import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ScrollText } from "lucide-react";
import { PATCH_NOTES, PATCH_NOTES_DESCRIPTION } from "@/data/patch-notes";

/** Beta tag + Patch Notes button, styled to match the Draft Assistant. */
export function PatchNotesButton() {
  return (
    <div className="flex items-center gap-2">
      <span className="inline-flex items-center rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest text-primary">
        Beta
      </span>
      <Dialog>
        <DialogTrigger asChild>
          <button
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
            title="Patch Notes"
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Patch Notes</span>
          </button>
        </DialogTrigger>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ScrollText className="h-4 w-4 text-primary" />
              Patch Notes
            </DialogTitle>
            <DialogDescription>{PATCH_NOTES_DESCRIPTION}</DialogDescription>
          </DialogHeader>
          <div className="space-y-6 max-h-[60vh] overflow-y-auto pr-1">
            <div className="space-y-5 border-l border-border/40 pl-3.5">
              {PATCH_NOTES.map((note, i) => (
                <div key={i}>
                  <div className="flex items-baseline gap-2 mb-1.5">
                    <span className="text-sm font-bold text-primary">{note.title}</span>
                    <span className="text-xs text-muted-foreground">{note.date}</span>
                  </div>
                  <ul className="space-y-1">
                    {note.changes.map((c, j) => (
                      <li key={j} className="flex items-start gap-2 text-sm text-foreground/80">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" />
                        {c}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
