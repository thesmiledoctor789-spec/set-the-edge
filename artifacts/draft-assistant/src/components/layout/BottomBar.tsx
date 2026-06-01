import { useState, useEffect } from "react";
import { ScrollText, MessageSquare, X, Send } from "lucide-react";
import { useUser, useAuth } from "@clerk/react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type PatchEntry = { version: string; date: string; notes: string[] };
type PatchCategory = { category: string; entries: PatchEntry[] };

const PATCH_NOTES: PatchCategory[] = [
  {
    category: "General",
    entries: [
      {
        version: "0.6",
        date: "June 1, 2026",
        notes: [
          "Rebranded to DraftEdge with a new home screen for all tools",
          "Patch notes are now split by tool so updates are easier to follow",
        ],
      },
    ],
  },
  {
    category: "Best Ball Assistant",
    entries: [
      {
        version: "0.6",
        date: "June 1, 2026",
        notes: [
          "Added automatic and manual modes for locking in your roster build",
          "Smarter recommendation logic: every pick option stays visible with consistent, honest advance rates",
          "Added confidence signals so you can see how strong each recommendation is",
          "The advisor now explains which positions your locked build rules out",
          "Various bug fixes and reliability improvements",
          "The assistant now opens from the new DraftEdge home screen",
          "Added a Back button to return to the home screen from any tool",
          "Cleaned up wording throughout the tool",
        ],
      },
      {
        version: "0.5",
        date: "May 16, 2026",
        notes: [
          "Swapped WR and TE colors throughout the app",
          "Pressing Enter on a player search now immediately logs the top result to your team",
          "Clicking a player in the search dropdown now logs the pick directly, no extra step",
        ],
      },
      {
        version: "0.4",
        date: "May 12, 2026",
        notes: [
          "Updated ADP and team data for all 388 players",
          "Stacks tab now correctly detects multi-player team groupings",
          "Draft history entries now show players last names as the title",
          "Draft list order is now stable, sorted by start date",
        ],
      },
      {
        version: "0.3",
        date: "May 10, 2026",
        notes: [
          "Updated player pool and ADP rankings",
          "Improved recommendation logic to better reflect high-volume draft scenarios",
          "Simplified language throughout",
          "Trash icon mid-draft now permanently deletes the draft",
          "New Home button saves your current draft and returns to setup",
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
    ],
  },
];

export function BottomBar() {
  const [patchOpen, setPatchOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const { user, isSignedIn } = useUser();
  const { getToken } = useAuth();

  // Register user in DB whenever they're signed in
  useEffect(() => {
    if (!isSignedIn || !user) return;
    getToken().then((token) => {
      if (!token) return;
      fetch(`${BASE}/api/feedback/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          email: user.primaryEmailAddress?.emailAddress,
          firstName: user.firstName,
          lastName: user.lastName,
        }),
      }).catch(() => {});
    });
  }, [isSignedIn, user?.id]);

  const handleSend = async () => {
    if (!message.trim()) return;
    setSending(true);
    setError("");
    try {
      const token = await getToken();
      const res = await fetch(`${BASE}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: message.trim(),
          email: user?.primaryEmailAddress?.emailAddress,
          firstName: user?.firstName,
          lastName: user?.lastName,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      setSent(true);
      setMessage("");
    } catch {
      setError("Failed to send. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleClose = () => {
    setFeedbackOpen(false);
    setSent(false);
    setError("");
    setMessage("");
  };

  return (
    <>
      {/* Bottom bar — full-width with background so it never bleeds over content on mobile */}
      <div className="fixed bottom-0 left-0 right-0 z-50 flex items-center justify-between px-4 py-2 bg-background border-t border-border/40">
        {/* Left: BETA + Patch Notes */}
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest text-primary">
            Beta
          </span>
          <button
            onClick={() => setPatchOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
          >
            <ScrollText className="h-3.5 w-3.5" />
            Patch Notes
          </button>
        </div>

        {/* Right: Feedback (signed-in users only) */}
        {isSignedIn && (
          <button
            onClick={() => setFeedbackOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Feedback
          </button>
        )}
      </div>

      {/* Patch Notes dialog */}
      <Dialog open={patchOpen} onOpenChange={setPatchOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ScrollText className="h-4 w-4 text-primary" />
              Patch Notes
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-6 max-h-[60vh] overflow-y-auto pr-1">
            {PATCH_NOTES.map((group) => (
              <div key={group.category}>
                <h3 className="mb-2.5 text-[11px] font-bold uppercase tracking-widest text-foreground/60">
                  {group.category}
                </h3>
                <div className="space-y-5 border-l border-border/40 pl-3.5">
                  {group.entries.map((entry) => (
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
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Feedback dialog */}
      <Dialog open={feedbackOpen} onOpenChange={handleClose}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-primary" />
              Send Feedback
            </DialogTitle>
          </DialogHeader>

          {sent ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-sm text-foreground/80">Thanks for the feedback!</p>
              <button
                onClick={handleClose}
                className="mt-2 text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                Close
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">Bug reports, suggestions, anything. I read every one.</p>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="What's on your mind?"
                rows={4}
                className="w-full rounded-md border border-border bg-secondary/30 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary/40 resize-none"
              />
              {error && <p className="text-xs text-destructive">{error}</p>}
              <button
                onClick={handleSend}
                disabled={sending || !message.trim()}
                className="w-full flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-background hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <Send className="h-3.5 w-3.5" />
                {sending ? "Sending…" : "Send"}
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
