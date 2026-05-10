import { useState } from "react";
import { ScrollText } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const PATCH_NOTES: { version: string; date: string; notes: string[] }[] = [
  {
    version: "0.3",
    date: "May 10, 2025",
    notes: [
      "Updated player pool and ADP rankings",
      "Improved recommendation logic to better reflect high-volume draft scenarios",
    ],
  },
  {
    version: "0.2",
    date: "May 8, 2026",
    notes: [
      "Added Account page with exposure, stacks, and draft history",
      "Cross-device draft sync via cloud save",
      "Draft position selector on setup screen",
    ],
  },
  {
    version: "0.1",
    date: "March 24, 2026",
    notes: [
      "Initial release",
      "Live draft advisor powered by 1.96M historical BBM teams",
      "Position recommendations with advance rate data",
      "ADP lookup and player search",
    ],
  },
];

export function BottomBar() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2">
        <span className="inline-flex items-center rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest text-primary">
          Beta
        </span>
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
        >
          <ScrollText className="h-3.5 w-3.5" />
          Patch Notes
        </button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ScrollText className="h-4 w-4 text-primary" />
              Patch Notes
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-5 max-h-[60vh] overflow-y-auto pr-1">
            {PATCH_NOTES.map((entry) => (
              <div key={entry.version}>
                <div className="flex items-baseline gap-2 mb-1.5">
                  <span className="text-sm font-bold text-primary">v{entry.version}</span>
                  <span className="text-xs text-muted-foreground">{entry.date}</span>
                </div>
                <ul className="space-y-1">
                  {entry.notes.map((note, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-foreground/80">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" />
                      {note}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
