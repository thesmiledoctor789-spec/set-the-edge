import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sparkles } from "lucide-react";
import { PATCH_NOTES } from "@/data/patch-notes";

export function PatchNotesButton() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="hidden sm:flex gap-1.5 text-muted-foreground hover:text-primary"
          title="What's new on DraftIQu"
        >
          <Sparkles className="w-3.5 h-3.5" />
          What's New
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>What's New</DialogTitle>
          <DialogDescription>Latest updates to the Season Record Predictor.</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[60vh] pr-3">
          <div className="space-y-6">
            {PATCH_NOTES.map((note, i) => (
              <div key={i}>
                <div className="flex items-baseline justify-between gap-3 mb-2">
                  <h3 className="text-sm font-bold text-primary">{note.title}</h3>
                  <span className="text-xs font-mono text-muted-foreground shrink-0">
                    {new Date(note.date + "T12:00:00").toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {note.changes.map((c, j) => (
                    <li key={j} className="text-sm text-muted-foreground flex gap-2">
                      <span className="text-primary shrink-0 mt-0.5">•</span>
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
